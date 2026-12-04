import { Router, type RequestHandler, type Response } from 'express'
import createError from 'http-errors'

import type { Services } from '../../services'
import { movementEstablishmentLabel, statusTag } from '../../utils/propertyList'
import { isRemoveReason, removalDateLabel, REMOVE_REASONS, removeResultStatus } from '../../utils/removeContainer'
import requireManageRole from '../../middleware/requireManageRole'
import type { PrisonerPropertyContainer } from '../../data/prisonerPropertyApiTypes'
import { type JourneyContext, loadRemovableContainer, resolveContext } from '../journeyHelpers'

interface EstablishmentOption {
  id: string
  name: string
}

// ---- Remove a property container journey (gated on the manage role) ----

export default function removeContainerRoutes(
  { auditService, prisonerPropertyService, userService }: Services,
  requireActivePrisonMw: RequestHandler,
): Router {
  const router = Router()

  const removeBackUrl = (ctx: JourneyContext, origin: 'list' | 'person'): string =>
    origin === 'list' ? '/' : `/prisoner/${ctx.prisonerNumber}`

  const renderRemoveReason = (
    res: Response,
    ctx: JourneyContext,
    container: PrisonerPropertyContainer,
    origin: 'list' | 'person',
    options: {
      selected?: string
      receivingEstablishment?: string
      establishments?: EstablishmentOption[]
      errorList?: { text: string; href: string }[]
      errorBanner?: string
    } = {},
  ) =>
    res.render('pages/removeContainer/reason', {
      prisonerNumber: ctx.prisonerNumber,
      container,
      prisonerName: container.prisonerName,
      prisonerEstablishment: movementEstablishmentLabel(
        container.prisonerMovementStatus,
        container.prisonerCurrentPrisonName,
      ),
      status: statusTag(container.currentStatus),
      reasons: REMOVE_REASONS.map(reason => ({
        value: reason.value,
        text: reason.text,
        checked: reason.value === options.selected,
      })),
      receivingEstablishment: options.receivingEstablishment,
      establishments: (options.establishments || []).map(est => ({
        value: est.id,
        text: est.name,
        selected: est.id === options.receivingEstablishment,
      })),
      errorList: options.errorList ?? [],
      errorBanner: options.errorBanner,
      backUrl: removeBackUrl(ctx, origin),
    })

  const getEstablishments = async (username: string, activeCaseloadId: string): Promise<EstablishmentOption[]> => {
    try {
      const agencies = await prisonerPropertyService.getAllAgencies(username)
      return agencies
        .filter(agency => agency.agencyId !== activeCaseloadId && agency.active)
        .map((agency): EstablishmentOption => ({ id: agency.agencyId, name: agency.name }))
    } catch {
      return []
    }
  }

  router.get(
    '/prisoner/:prisonerNumber/remove-container/:id',
    requireManageRole,
    requireActivePrisonMw,
    async (req, res, next) => {
      const ctx = await resolveContext(userService, req, res, next)
      if (!ctx) return undefined
      const { username } = res.locals.user
      const id = String(req.params.id)

      const container = await loadRemovableContainer(
        prisonerPropertyService,
        ctx.prisonerNumber,
        id,
        username,
        ctx.activeCaseloadId,
      )
      if (!container) return next(createError(404, 'Property container not found'))

      let establishments: EstablishmentOption[] = []
      try {
        establishments = await getEstablishments(username, ctx.activeCaseloadId)
      } catch {
        // If we can't load establishments, we'll still show the page but without the select
        // The user won't be able to select a transfer destination, which will be caught by validation
      }

      const origin = req.query.from === 'list' ? 'list' : 'person'
      req.session.removeContainerJourney = { prisonerNumber: ctx.prisonerNumber, containerId: id, origin }
      return renderRemoveReason(res, ctx, container, origin, {
        establishments,
        errorBanner: req.flash('error')[0],
      })
    },
  )

  router.post(
    '/prisoner/:prisonerNumber/remove-container/:id',
    requireManageRole,
    requireActivePrisonMw,
    async (req, res, next) => {
      const ctx = await resolveContext(userService, req, res, next)
      if (!ctx) return undefined
      const { username } = res.locals.user
      const id = String(req.params.id)
      const origin = req.session.removeContainerJourney?.origin ?? 'person'

      const container = await loadRemovableContainer(
        prisonerPropertyService,
        ctx.prisonerNumber,
        id,
        username,
        ctx.activeCaseloadId,
      )
      if (!container) return next(createError(404, 'Property container not found'))

      const { outcome, receivingEstablishment } = req.body
      if (!isRemoveReason(outcome)) {
        const establishments = await getEstablishments(username, ctx.activeCaseloadId)

        return renderRemoveReason(res, ctx, container, origin, {
          establishments,
          errorList: [{ text: 'Select why you are removing this property container record', href: '#outcome' }],
        })
      }

      // Validate receiving prison when transfer is selected
      if (outcome === 'TRANSFERRED') {
        if (!receivingEstablishment) {
          const establishments = await getEstablishments(username, ctx.activeCaseloadId)

          return renderRemoveReason(res, ctx, container, origin, {
            selected: outcome,
            receivingEstablishment,
            establishments,
            errorList: [
              {
                text: 'Select the establishment where the property container is being sent to',
                href: '#receivingEstablishment',
              },
            ],
          })
        }

        // Validate that the receiving prison is a valid, active establishment
        try {
          const agencies = await prisonerPropertyService.getAllAgencies(username)
          const validPrison = agencies.find(a => a.agencyId === receivingEstablishment && a.active)
          if (!validPrison) {
            const establishments = await getEstablishments(username, ctx.activeCaseloadId)

            return renderRemoveReason(res, ctx, container, origin, {
              selected: outcome,
              receivingEstablishment,
              establishments,
              errorList: [
                {
                  text: 'Select the establishment where the property container is being sent to',
                  href: '#receivingEstablishment',
                },
              ],
            })
          }
        } catch (error) {
          return next(error)
        }
      }

      req.session.removeContainerJourney = {
        prisonerNumber: ctx.prisonerNumber,
        containerId: id,
        origin,
        outcome,
        toPrisonId: outcome === 'TRANSFERRED' ? receivingEstablishment : undefined,
      }

      if (
        outcome === 'TRANSFERRED' &&
        (container.prisonerMovementStatus !== 'IN_ESTABLISHMENT' ||
          container.prisonerCurrentPrisonId !== receivingEstablishment)
      ) {
        return res.redirect(`/prisoner/${ctx.prisonerNumber}/remove-container/${id}/interruption`)
      }

      return res.redirect(`/prisoner/${ctx.prisonerNumber}/remove-container/${id}/check`)
    },
  )

  router.get(
    '/prisoner/:prisonerNumber/remove-container/:id/interruption',
    requireManageRole,
    requireActivePrisonMw,
    async (req, res, next) => {
      const ctx = await resolveContext(userService, req, res, next)
      if (!ctx) return undefined
      const { username } = res.locals.user
      const id = String(req.params.id)
      const journey = req.session.removeContainerJourney

      if (
        journey?.prisonerNumber !== ctx.prisonerNumber ||
        journey.containerId !== id ||
        journey.outcome !== 'TRANSFERRED' ||
        !journey.toPrisonId
      ) {
        return res.redirect(`/prisoner/${ctx.prisonerNumber}/remove-container/${id}`)
      }

      const container = await loadRemovableContainer(
        prisonerPropertyService,
        ctx.prisonerNumber,
        id,
        username,
        ctx.activeCaseloadId,
      )
      if (!container) return next(createError(404, 'Property container not found'))

      const agencies = await prisonerPropertyService.getAllAgencies(username)
      const receivingEstablishment = agencies.find(agency => agency.agencyId === journey.toPrisonId)
      if (!receivingEstablishment) return next(createError(404, 'Receiving establishment not found'))

      return res.render('pages/removeContainer/interruption', {
        prisonerName: container.prisonerName,
        receivingEstablishmentName: receivingEstablishment.name,
        continueUrl: `/prisoner/${ctx.prisonerNumber}/remove-container/${id}/check`,
        backUrl: `/prisoner/${ctx.prisonerNumber}/remove-container/${id}`,
      })
    },
  )

  router.get(
    '/prisoner/:prisonerNumber/remove-container/:id/check',
    requireManageRole,
    requireActivePrisonMw,
    async (req, res, next) => {
      const ctx = await resolveContext(userService, req, res, next)
      if (!ctx) return undefined
      const { username } = res.locals.user
      const id = String(req.params.id)
      const journey = req.session.removeContainerJourney

      if (journey?.containerId !== id || !journey?.outcome) {
        return res.redirect(`/prisoner/${ctx.prisonerNumber}/remove-container/${id}`)
      }

      const container = await loadRemovableContainer(
        prisonerPropertyService,
        ctx.prisonerNumber,
        id,
        username,
        ctx.activeCaseloadId,
      )
      if (!container) return next(createError(404, 'Property container not found'))

      let receivingEstablishmentName: string | null = null
      if (journey.outcome === 'TRANSFERRED' && journey.toPrisonId) {
        try {
          const agencies = await prisonerPropertyService.getAllAgencies(username)
          const agency = agencies.find(a => a.agencyId === journey.toPrisonId)
          receivingEstablishmentName = agency?.name ?? null
        } catch {
          // Log error but don't fail - fall back to null
        }
      }

      return res.render('pages/removeContainer/checkAnswers', {
        prisonerNumber: ctx.prisonerNumber,
        prisonerName: container.prisonerName,
        prisonerEstablishment: movementEstablishmentLabel(
          container.prisonerMovementStatus,
          container.prisonerCurrentPrisonName,
        ),
        container,
        outcome: journey.outcome,
        receivingEstablishmentName,
        resultStatus: removeResultStatus(journey.outcome),
        removalDateLabel: removalDateLabel(journey.outcome),
        removalDate: new Date().toISOString().slice(0, 10),
        backUrl: `/prisoner/${ctx.prisonerNumber}/remove-container/${id}`,
      })
    },
  )

  router.post(
    '/prisoner/:prisonerNumber/remove-container/:id/confirm',
    requireManageRole,
    requireActivePrisonMw,
    async (req, res, next) => {
      const ctx = await resolveContext(userService, req, res, next)
      if (!ctx) return undefined
      const { username } = res.locals.user
      const id = String(req.params.id)
      const journey = req.session.removeContainerJourney

      if (journey?.containerId !== id || !journey?.outcome) {
        return res.redirect(`/prisoner/${ctx.prisonerNumber}/remove-container/${id}`)
      }

      try {
        await prisonerPropertyService.removeContainer(
          id,
          {
            outcome: journey.outcome,
            toPrisonId: journey.outcome === 'TRANSFERRED' ? journey.toPrisonId : undefined,
          },
          username,
        )
      } catch (error) {
        const status = (error as { responseStatus?: number }).responseStatus
        if (status === 409) {
          req.flash('error', 'This property container has already been removed.')
          return res.redirect(`/prisoner/${ctx.prisonerNumber}/remove-container/${id}`)
        }
        return next(error)
      }

      await auditService.logAuditEvent(
        {
          action: 'DELETE_PROPERTY_CONTAINER',
          who: username,
          subjectId: ctx.prisonerNumber,
          subjectType: 'PRISONER_ID',
          correlationId: req.id,
          details: { containerId: id, outcome: journey.outcome },
        },
        { throwOnError: false, logOnError: true },
      )

      const { origin } = journey
      req.session.removeContainerJourney = undefined
      req.flash('success', 'Property container removed')
      return res.redirect(origin === 'list' ? '/' : `/prisoner/${ctx.prisonerNumber}`)
    },
  )

  return router
}
