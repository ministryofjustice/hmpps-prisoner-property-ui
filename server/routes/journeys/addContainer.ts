import { Router, type Request, type RequestHandler, type Response } from 'express'

import type { Services } from '../../services'
import config from '../../config'
import {
  ALL_CONTAINER_TYPES,
  buildPagination,
  containerTypeLabel,
  DEFAULT_PAGE_SIZE,
  statusTag,
} from '../../utils/propertyList'
import { formatDateTime } from '../../utils/utils'
import {
  errorCodeOf,
  matchableContainers,
  resolvePreviousSealNumbers,
  toContainerBlocks,
  validateContainers,
  validatePreviousSealNumbers,
  type ParsedDetails,
  type FieldError,
  type ContainerBlock,
} from '../../utils/addContainer'
import requireManageRole from '../../middleware/requireManageRole'
import { requirePrisonerAtThisPrison } from '../../middleware/requirePrisonerAccess'
import {
  BOX_PAGE_SIZE,
  isoToParts,
  type JourneyContext,
  manageLocationsHrefFor,
  resolveContext,
} from '../journeyHelpers'

// ---- Add property container(s) journey: search for a person, then add one or more (manage role) ----

export default function addContainerRoutes(services: Services, requireActivePrisonMw: RequestHandler): Router {
  const { auditService, prisonerPropertyService, prisonerService, userService } = services
  const router = Router()

  // Property can only be added for someone held at the user's prison or who already has property there. The
  // search entry point is limited to the user's prison, but every step takes the prison number from the URL,
  // so each one checks it.
  const requirePrisonerHere = requirePrisonerAtThisPrison(services)

  type AddContainerJourney = NonNullable<import('express-session').SessionData['addContainerJourney']>
  type AddContainerDraft = AddContainerJourney['containers'][number]

  // The next container that still needs a storage decision, from `from` onwards, and which step it needs:
  // excess property first chooses where it is stored ('where-stored'), then picks a prison location only if it
  // was not sent off-site to Branston; other types just pick a location. null when all are resolved.
  const nextStep = (
    containers: AddContainerDraft[],
    from: number,
  ): { index: number; step: 'where-stored' | 'location' } | null => {
    for (let i = from; i < containers.length; i += 1) {
      const c = containers[i]
      if (c.containerType === 'EXCESS') {
        if (!c.storageChoice) return { index: i, step: 'where-stored' }
        if (c.storageChoice === 'internal' && !c.internalLocationId) return { index: i, step: 'location' }
      } else if (!c.internalLocationId) {
        return { index: i, step: 'location' }
      }
    }
    return null
  }

  // The URL of the next step (the check-answers page when there is none left).
  const nextStepUrl = (prisonerNumber: string, next: ReturnType<typeof nextStep>): string =>
    next === null
      ? `/prisoner/${prisonerNumber}/add-container/check`
      : `/prisoner/${prisonerNumber}/add-container/${next.step}/${next.index}`

  // The prisoner's display name, from their property if any, else prisoner-search (zero-property people
  // reached via the search entry have no property yet). Null if it can't be resolved.
  const resolvePrisonerName = async (prisonerNumber: string, username: string): Promise<string | null> => {
    const property = await prisonerPropertyService.getPropertyForPrisoner(prisonerNumber, username)
    if (property[0]?.prisonerName) return property[0].prisonerName
    try {
      const prisoner = await prisonerService.getPrisonerDetails(prisonerNumber, username)
      return [prisoner.firstName, prisoner.lastName].filter(Boolean).join(' ') || null
    } catch {
      return null
    }
  }

  // The raw view model for a stored draft (disposal date split into date-input parts).
  const draftToView = (c: AddContainerDraft) => ({
    sealNumber: c.sealNumber ?? '',
    previousSealNumber: c.previousSealNumber ?? '',
    incomingContainerId: c.incomingContainer?.selectedFromMultiple ? c.incomingContainer.id : undefined,
    containerType: c.containerType,
    disposalDate: isoToParts(c.proposedDisposalDate),
  })

  const choiceKey = (block: ContainerBlock) => {
    const previousSeal = block.previousSealNumber?.trim()
    return {
      field: previousSeal ? ('previousSealNumber' as const) : ('sealNumber' as const),
      seal: (previousSeal || block.sealNumber || '').trim().toLowerCase(),
    }
  }

  const matchingChoices = (journey: AddContainerJourney, block: ContainerBlock, index: number) => {
    const choices = journey.incomingChoices?.[index]
    const key = choiceKey(block)
    return choices?.field === key.field && choices.seal === key.seal ? choices : undefined
  }

  const withChoices = (journey: AddContainerJourney, blocks: ContainerBlock[]) =>
    blocks.map((block, index) => {
      const choices = matchingChoices(journey, block, index)
      return { ...block, incomingChoices: choices?.items }
    })

  const renderAddDetails = async (
    req: Request,
    res: Response,
    ctx: JourneyContext,
    origin: 'list' | 'person',
    containers: unknown[],
    errorList: { text: string; href: string }[] = [],
  ) => {
    const { username } = res.locals.user
    return res.render('pages/addContainer/details', {
      prisonerNumber: ctx.prisonerNumber,
      prisonerName: await resolvePrisonerName(ctx.prisonerNumber, username),
      establishmentName: ctx.activeCaseloadName,
      containers,
      containerTypes: ALL_CONTAINER_TYPES.map(type => ({ value: type, text: containerTypeLabel(type) })),
      errorList,
      // Per-field messages keyed by input id (e.g. containers-0-sealNumber), for inline display.
      fieldErrors: Object.fromEntries(errorList.map(e => [e.href.slice(1), e.text])),
      errorBanner: req.flash('error')[0],
      backUrl: origin === 'list' ? '/add-container' : `/prisoner/${ctx.prisonerNumber}`,
    })
  }

  // Entry point 1 (establishment list): search for the person to add property for.
  router.get('/add-container', requireManageRole, requireActivePrisonMw, async (req, res) => {
    const { token, username } = res.locals.user
    const { activeCaseloadId, activeCaseloadName } = await userService.getActiveCaseload(token)
    if (!activeCaseloadId) return res.render('pages/noCaseload')

    const term = String(req.query.q ?? '').trim()
    const searched = req.query.q !== undefined
    const parsedPage = Number.parseInt((req.query.page as string) ?? '1', 10)
    const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1

    let results = null
    let errorMessage
    if (searched && !term) {
      errorMessage = 'Enter a name or prison number'
    } else if (searched) {
      // Scoped to the user's own caseload - never a global search.
      const found = await prisonerService.searchPrisoners(term, activeCaseloadId, page - 1, DEFAULT_PAGE_SIZE, username)
      const baseQuery = new URLSearchParams({ q: term })
      results = {
        prisoners: found.content,
        pagination: buildPagination(page, found.totalPages, found.totalElements, found.size, baseQuery.toString()),
      }
    }

    return res.render('pages/addContainer/search', {
      establishmentName: activeCaseloadName,
      term,
      results,
      errorMessage,
      backUrl: '/',
    })
  })

  router.get(
    '/prisoner/:prisonerNumber/add-container',
    requireManageRole,
    requireActivePrisonMw,
    requirePrisonerHere,
    async (req, res, next) => {
      const ctx = await resolveContext(userService, req, res, next)
      if (!ctx) return undefined
      const origin = req.query.from === 'list' ? 'list' : 'person'
      req.session.addContainerJourney = {
        prisonerNumber: ctx.prisonerNumber,
        origin,
        containers: [{}],
      }
      return res.redirect(`/prisoner/${ctx.prisonerNumber}/add-container/details`)
    },
  )

  router.get(
    '/prisoner/:prisonerNumber/add-container/details',
    requireManageRole,
    requireActivePrisonMw,
    requirePrisonerHere,
    async (req, res, next) => {
      const ctx = await resolveContext(userService, req, res, next)
      if (!ctx) return undefined
      const journey = req.session.addContainerJourney
      if (journey?.prisonerNumber !== ctx.prisonerNumber) {
        return res.redirect(`/prisoner/${ctx.prisonerNumber}/add-container`)
      }
      return renderAddDetails(req, res, ctx, journey.origin, withChoices(journey, journey.containers.map(draftToView)))
    },
  )

  router.post(
    '/prisoner/:prisonerNumber/add-container/details',
    requireManageRole,
    requireActivePrisonMw,
    requirePrisonerHere,
    async (req, res, next) => {
      const ctx = await resolveContext(userService, req, res, next)
      if (!ctx) return undefined
      const journey = req.session.addContainerJourney
      if (journey?.prisonerNumber !== ctx.prisonerNumber) {
        return res.redirect(`/prisoner/${ctx.prisonerNumber}/add-container`)
      }

      journey.receiveContainersEnabledAtResolution = undefined
      const blocks = toContainerBlocks(req.body.containers).map((block, index) => {
        if (journey.incomingChoices?.[index] && !matchingChoices(journey, block, index)) {
          return { ...block, incomingContainerId: undefined }
        }
        return block
      })
      const selectedIds = blocks.map(block => block.incomingContainerId)
      journey.incomingChoices = blocks.map((block, index) => {
        const choices = matchingChoices(journey, block, index)
        return choices || null
      })

      // "Add another": keep what's entered and append an empty block; no validation yet.
      if (req.body.action === 'addAnother') {
        return renderAddDetails(req, res, ctx, journey.origin, withChoices(journey, [...blocks, {}]))
      }

      const { values, errors } = validateContainers(blocks)
      if (!values) {
        return renderAddDetails(req, res, ctx, journey.origin, withChoices(journey, blocks), errors)
      }

      // A previous seal number must name property the person actually holds elsewhere, or the two records
      // never get matched and the same box ends up recorded twice. Checked here, against the person's own
      // property, so the error lands on the field rather than after the whole journey is submitted.
      const held = await prisonerPropertyService.getPropertyForPrisoner(ctx.prisonerNumber, res.locals.user.username)
      let resolved: (ParsedDetails & Pick<AddContainerDraft, 'incomingContainer'>)[] = values
      let sealErrors: FieldError[] = []
      if (config.receiveContainersEnabled) {
        resolved = await Promise.all(
          values.map(async (value, index) => {
            const field = value.previousSealNumber ? 'previousSealNumber' : 'sealNumber'
            const seal = value.previousSealNumber || value.sealNumber
            const href = `#containers-${index}-${field}`
            const prefix = values.length > 1 ? `Container ${index + 1}: ` : ''
            try {
              const matches = await prisonerPropertyService.findIncomingContainer(
                ctx.prisonerNumber,
                ctx.activeCaseloadId,
                seal,
                res.locals.user.username,
              )
              if (!matches.length) throw new Error('Incoming container lookup returned an empty list')
              const selectedId = selectedIds[index]
              if (matches.length > 1 || selectedId) {
                journey.incomingChoices![index] = {
                  ...choiceKey(value),
                  items: matches.map(match => ({
                    id: match.id,
                    text: `${match.prisonName || held.find(container => container.prisonId === match.prisonId)?.prisonName || match.prisonId} - ${containerTypeLabel(match.containerType)}`,
                    hint: `Added ${formatDateTime(match.createDateTime) || 'date not known'}; reference ${match.id}`,
                  })),
                }
              } else {
                journey.incomingChoices![index] = null
              }
              const incoming = selectedId ? matches.find(match => match.id === selectedId) : matches[0]
              if (!incoming || (!selectedId && matches.length > 1)) {
                sealErrors.push({
                  text: `${prefix}Select which incoming property container to receive`,
                  href: `#containers-${index}-incomingContainerId`,
                })
                return value
              }
              const prisonName =
                incoming.prisonName ||
                held.find(container => container.prisonId === incoming.prisonId)?.prisonName ||
                incoming.prisonId
              return {
                ...value,
                incomingContainer: {
                  id: incoming.id,
                  prisonName,
                  currentStatus: incoming.currentStatus,
                  selectedFromMultiple: !!selectedId,
                },
                containerType: incoming.containerType,
                proposedDisposalDate: incoming.proposedDisposalDate ?? undefined,
              }
            } catch (error) {
              const status = (error as { responseStatus?: number }).responseStatus
              if (status === 404 && errorCodeOf(error) === 'INCOMING_CONTAINER_NOT_FOUND') {
                if (selectedIds[index]) {
                  sealErrors.push({
                    text: `${prefix}The selected incoming property is no longer available for this seal number. Check the number and try again`,
                    href,
                  })
                } else if (value.previousSealNumber) {
                  sealErrors.push({
                    text: `${prefix}There is no incoming property with seal number ${seal} for this person. Check the number, or leave it blank if this is new property`,
                    href,
                  })
                }
                return value
              }
              throw error
            }
          }),
        )
        const matchedIds = new Set<string>()
        resolved.forEach((value, index) => {
          if (!value.incomingContainer) return
          if (matchedIds.has(value.incomingContainer.id)) {
            sealErrors.push({
              text: `Container ${index + 1}: This property has already been matched to another container in this journey`,
              href: `#containers-${index}-${value.previousSealNumber ? 'previousSealNumber' : 'sealNumber'}`,
            })
          }
          matchedIds.add(value.incomingContainer.id)
        })
        sealErrors.sort((first, second) => first.href.localeCompare(second.href, undefined, { numeric: true }))
      } else {
        const matchable = matchableContainers(held, ctx.activeCaseloadId)
        resolved = resolvePreviousSealNumbers(values, matchable)
        sealErrors = validatePreviousSealNumbers(resolved, matchable)
      }
      if (sealErrors.length) {
        return renderAddDetails(req, res, ctx, journey.origin, withChoices(journey, blocks), sealErrors)
      }

      // Keep the storage decision already made for a container at the same index (editing from Check your
      // answers), but only while its type is unchanged - changing the type (e.g. to/from Excess) resets the
      // storage choice so the correct steps are taken again.
      const containers: AddContainerDraft[] = resolved.map((v, i) => {
        const previous = journey.containers[i]
        const keep = previous?.containerType === v.containerType
        return {
          sealNumber: v.sealNumber,
          previousSealNumber: v.previousSealNumber,
          automaticMatch: v.automaticMatch,
          incomingContainer: v.incomingContainer,
          containerType: v.containerType,
          proposedDisposalDate: v.proposedDisposalDate,
          storageChoice: keep ? previous?.storageChoice : undefined,
          internalLocationId: keep ? previous?.internalLocationId : undefined,
          locationName: keep ? previous?.locationName : undefined,
        }
      })
      req.session.addContainerJourney = {
        ...journey,
        containers,
        receiveContainersEnabledAtResolution: config.receiveContainersEnabled,
      }

      return res.redirect(nextStepUrl(ctx.prisonerNumber, nextStep(containers, 0)))
    },
  )

  // Excess property only: choose whether it is stored off-site at Branston or in a prison location.
  router.get(
    '/prisoner/:prisonerNumber/add-container/where-stored/:index',
    requireManageRole,
    requireActivePrisonMw,
    requirePrisonerHere,
    async (req, res, next) => {
      const ctx = await resolveContext(userService, req, res, next)
      if (!ctx) return undefined
      const journey = req.session.addContainerJourney
      const index = Number.parseInt(String(req.params.index), 10)
      const draft = journey?.containers?.[index]
      if (journey?.prisonerNumber !== ctx.prisonerNumber || !draft?.sealNumber || draft.containerType !== 'EXCESS') {
        return res.redirect(`/prisoner/${ctx.prisonerNumber}/add-container/details`)
      }
      return res.render('pages/addContainer/whereStored', {
        prisonerNumber: ctx.prisonerNumber,
        index,
        sealNumber: draft.sealNumber,
        storageChoice: draft.storageChoice,
        backUrl: `/prisoner/${ctx.prisonerNumber}/add-container/details`,
        errorBanner: req.flash('error')[0],
      })
    },
  )

  router.post(
    '/prisoner/:prisonerNumber/add-container/where-stored/:index',
    requireManageRole,
    requireActivePrisonMw,
    requirePrisonerHere,
    async (req, res, next) => {
      const ctx = await resolveContext(userService, req, res, next)
      if (!ctx) return undefined
      const journey = req.session.addContainerJourney
      const index = Number.parseInt(String(req.params.index), 10)
      const draft = journey?.containers?.[index]
      if (journey?.prisonerNumber !== ctx.prisonerNumber || !draft || draft.containerType !== 'EXCESS') {
        return res.redirect(`/prisoner/${ctx.prisonerNumber}/add-container/details`)
      }

      const rawChoice = req.body.storageChoice
      const storageChoice = rawChoice === 'internal' || rawChoice === 'branston' ? rawChoice : undefined
      if (!storageChoice) {
        req.flash('error', 'Select where this property is stored')
        return res.redirect(`/prisoner/${ctx.prisonerNumber}/add-container/where-stored/${index}`)
      }

      // Branston is off-site with no internal location, so clear any location previously picked.
      journey.containers[index] = {
        ...draft,
        storageChoice,
        internalLocationId: storageChoice === 'branston' ? undefined : draft.internalLocationId,
        locationName: storageChoice === 'branston' ? undefined : draft.locationName,
      }
      req.session.addContainerJourney = journey

      return res.redirect(nextStepUrl(ctx.prisonerNumber, nextStep(journey.containers, index)))
    },
  )

  router.get(
    '/prisoner/:prisonerNumber/add-container/location/:index',
    requireManageRole,
    requireActivePrisonMw,
    requirePrisonerHere,
    async (req, res, next) => {
      const ctx = await resolveContext(userService, req, res, next)
      if (!ctx) return undefined
      const journey = req.session.addContainerJourney
      const index = Number.parseInt(String(req.params.index), 10)
      const draft = journey?.containers?.[index]
      if (journey?.prisonerNumber !== ctx.prisonerNumber || !draft?.sealNumber || !draft?.containerType) {
        return res.redirect(`/prisoner/${ctx.prisonerNumber}/add-container/details`)
      }

      const { username } = res.locals.user
      const rawQuery = req.query.query
      const query = String(rawQuery ?? '').trim() || undefined
      const searchError = rawQuery !== undefined && !query // Search clicked with an empty box
      const parsedPage = Number.parseInt((req.query.page as string) ?? '1', 10)
      const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1

      const result = await prisonerPropertyService.getBoxLocations(
        ctx.activeCaseloadId,
        { query, page: page - 1, size: BOX_PAGE_SIZE },
        username,
      )

      // Other containers being added in this same journey may already be assigned to a location but not
      // yet saved, so the API's spaces figure does not reflect them. Subtract those pending claims so the
      // user cannot over-fill a location across a multi-container add (the API is still the final backstop).
      const claimedByDraft = new Map<string, number>()
      journey.containers.forEach((container, i) => {
        if (i !== index && container.internalLocationId) {
          claimedByDraft.set(container.internalLocationId, (claimedByDraft.get(container.internalLocationId) ?? 0) + 1)
        }
      })
      const locations = result.content.map(location => ({
        ...location,
        availableSpaces: location.availableSpaces - (claimedByDraft.get(location.id) ?? 0),
      }))

      const baseQuery = new URLSearchParams()
      if (query) baseQuery.set('query', query)

      return res.render('pages/addContainer/location', {
        prisonerNumber: ctx.prisonerNumber,
        sealNumber: draft.sealNumber,
        query: query ?? '',
        locations,
        pagination: buildPagination(page, result.totalPages, result.totalElements, result.size, baseQuery.toString()),
        searchError,
        errorBanner: req.flash('error')[0],
        // Excess reached the location step by choosing "a prison location", so Back returns to that choice.
        backUrl:
          draft.containerType === 'EXCESS'
            ? `/prisoner/${ctx.prisonerNumber}/add-container/where-stored/${index}`
            : `/prisoner/${ctx.prisonerNumber}/add-container/details`,
        manageLocationsHref: manageLocationsHrefFor(req, res.locals.user.userRoles),
      })
    },
  )

  router.post(
    '/prisoner/:prisonerNumber/add-container/location/:index',
    requireManageRole,
    requireActivePrisonMw,
    requirePrisonerHere,
    async (req, res, next) => {
      const ctx = await resolveContext(userService, req, res, next)
      if (!ctx) return undefined
      const journey = req.session.addContainerJourney
      const index = Number.parseInt(String(req.params.index), 10)
      if (journey?.prisonerNumber !== ctx.prisonerNumber || !journey.containers[index]) {
        return res.redirect(`/prisoner/${ctx.prisonerNumber}/add-container/details`)
      }

      journey.containers[index] = {
        ...journey.containers[index],
        internalLocationId: req.body.internalLocationId,
        locationName: req.body.locationName,
      }
      req.session.addContainerJourney = journey

      return res.redirect(nextStepUrl(ctx.prisonerNumber, nextStep(journey.containers, index + 1)))
    },
  )

  router.get(
    '/prisoner/:prisonerNumber/add-container/check',
    requireManageRole,
    requireActivePrisonMw,
    requirePrisonerHere,
    async (req, res, next) => {
      const ctx = await resolveContext(userService, req, res, next)
      if (!ctx) return undefined
      const journey = req.session.addContainerJourney
      if (journey?.prisonerNumber !== ctx.prisonerNumber || !journey.containers.length) {
        return res.redirect(`/prisoner/${ctx.prisonerNumber}/add-container/details`)
      }
      if (journey.containers.some(c => !c.sealNumber || !c.containerType)) {
        return res.redirect(`/prisoner/${ctx.prisonerNumber}/add-container/details`)
      }
      const missing = nextStep(journey.containers, 0)
      if (missing !== null) {
        return res.redirect(nextStepUrl(ctx.prisonerNumber, missing))
      }

      const { username } = res.locals.user
      return res.render('pages/addContainer/checkAnswers', {
        prisonerNumber: ctx.prisonerNumber,
        prisonerName: await resolvePrisonerName(ctx.prisonerNumber, username),
        establishmentName: ctx.activeCaseloadName,
        containers: journey.containers.map((c, index) => ({
          index,
          sealNumber: c.sealNumber,
          previousSealNumber: c.previousSealNumber,
          automaticMatch: c.automaticMatch,
          incomingContainer: c.incomingContainer,
          receiptWarning:
            c.incomingContainer && c.incomingContainer.currentStatus !== 'TRANSFER'
              ? {
                  sourcePrisonName: c.incomingContainer.prisonName,
                  sourceStatus: statusTag(c.incomingContainer.currentStatus).text,
                }
              : undefined,
          containerType: c.containerType,
          proposedDisposalDate: c.proposedDisposalDate,
          // Excess sent off-site reads "Branston (offsite)"; excess in a prison location (or any other type)
          // shows its picked location.
          storageLocation:
            c.containerType === 'EXCESS' && c.storageChoice !== 'internal' ? 'Branston (offsite)' : c.locationName,
        })),
        backUrl: `/prisoner/${ctx.prisonerNumber}/add-container/details`,
      })
    },
  )

  router.post(
    '/prisoner/:prisonerNumber/add-container/confirm',
    requireManageRole,
    requireActivePrisonMw,
    requirePrisonerHere,
    async (req, res, next) => {
      const ctx = await resolveContext(userService, req, res, next)
      if (!ctx) return undefined
      const journey = req.session.addContainerJourney
      if (journey?.prisonerNumber !== ctx.prisonerNumber || !journey.containers.length) {
        return res.redirect(`/prisoner/${ctx.prisonerNumber}/add-container/details`)
      }
      if (journey.receiveContainersEnabledAtResolution !== config.receiveContainersEnabled) {
        req.flash('error', 'The receipt setting has changed. Check the property details again before continuing.')
        return res.redirect(`/prisoner/${ctx.prisonerNumber}/add-container/details`)
      }
      const { username } = res.locals.user
      let completedCount = 0
      try {
        // Sequential so seal-uniqueness is enforced deterministically and the first failure is surfaced.
        for (const c of journey.containers) {
          if (c.incomingContainer) {
            // eslint-disable-next-line no-await-in-loop
            await prisonerPropertyService.receiveContainer(
              c.incomingContainer.id,
              {
                prisonerNumber: ctx.prisonerNumber,
                receivingPrisonId: ctx.activeCaseloadId,
                sealNumber: c.sealNumber!,
                internalLocationId: c.internalLocationId,
                locationType: c.containerType === 'EXCESS' && c.storageChoice === 'branston' ? 'BRANSTON' : undefined,
              },
              username,
            )
          } else {
            // eslint-disable-next-line no-await-in-loop
            await prisonerPropertyService.createContainer(
              {
                prisonerNumber: ctx.prisonerNumber,
                prisonId: ctx.activeCaseloadId,
                containerType: c.containerType!,
                sealNumber: c.sealNumber!,
                previousSealNumber: config.receiveContainersEnabled
                  ? undefined
                  : c.previousSealNumber || c.automaticMatch?.sealNumber,
                internalLocationId: c.internalLocationId,
                // Excess sent off-site is stored at Branston (no internal location); otherwise the API infers
                // INTERNAL from the location id.
                locationType: c.containerType === 'EXCESS' && c.storageChoice === 'branston' ? 'BRANSTON' : undefined,
                proposedDisposalDate: c.proposedDisposalDate,
              },
              username,
            )
          }
          completedCount += 1
        }
      } catch (error) {
        if (completedCount > 0) {
          req.session.addContainerJourney = {
            ...journey,
            containers: journey.containers.slice(completedCount),
            incomingChoices: journey.incomingChoices?.slice(completedCount),
            completedContainerCount: (journey.completedContainerCount ?? 0) + completedCount,
          }
        }
        const partialCompletion =
          completedCount > 0
            ? ` ${completedCount} property container${completedCount === 1 ? ' was' : 's were'} added before this error. The remaining containers are saved for retry.`
            : ''
        const withPartialCompletion = (message: string) => `${message}${partialCompletion}`
        const status = (error as { responseStatus?: number }).responseStatus
        // completedCount identifies the container whose write failed, even in a mixed batch.
        if (
          journey.containers[completedCount]?.incomingContainer &&
          (status === 400 || status === 404 || status === 409)
        ) {
          const errorMessages = {
            400: 'The property container details or storage location are invalid. Check the container details and select a storage location with space, then try again.',
            404: "The incoming property container could not be found. Check this person's property and try again.",
            409: "The property container is no longer available to receive, or its seal number is already used by another container. Check this person's property before trying again.",
          }
          req.flash('error', withPartialCompletion(errorMessages[status]))
          return res.redirect(`/prisoner/${ctx.prisonerNumber}/add-container/details`)
        }
        if (status === 409) {
          req.flash(
            'error',
            withPartialCompletion(
              'A property container with this seal number already exists. Enter a different seal number.',
            ),
          )
          return res.redirect(`/prisoner/${ctx.prisonerNumber}/add-container/details`)
        }
        if (status === 400) {
          // The previous seal is checked on the details step against the person's own property, so getting
          // here means it stopped matching in between - the sending prison logged the transfer itself, say.
          // Distinguished by errorCode rather than message text so the wording can change independently.
          const failedToMatch = errorCodeOf(error) === 'PREVIOUS_SEAL_NUMBER_NOT_FOUND'
          req.flash(
            'error',
            withPartialCompletion(
              failedToMatch
                ? 'The previous seal number no longer matches property held for this person at another establishment. Check the number, or leave it blank if this is new property.'
                : 'A storage location could not be used. Check the containers and try again.',
            ),
          )
          return res.redirect(`/prisoner/${ctx.prisonerNumber}/add-container/details`)
        }
        return next(error)
      }

      await auditService.logAuditEvent(
        {
          action: 'CREATE_PROPERTY_CONTAINER',
          who: username,
          subjectId: ctx.prisonerNumber,
          subjectType: 'PRISONER_ID',
          correlationId: req.id,
          details: { count: (journey.completedContainerCount ?? 0) + journey.containers.length },
        },
        { throwOnError: false, logOnError: true },
      )

      const { origin } = journey
      const added = (journey.completedContainerCount ?? 0) + journey.containers.length
      req.session.addContainerJourney = undefined
      // One container is named, several are counted - "Property container added", "3 property containers added"
      req.flash('success', added === 1 ? 'Property container added' : `${added} property containers added`)
      return res.redirect(origin === 'list' ? '/' : `/prisoner/${ctx.prisonerNumber}`)
    },
  )

  return router
}
