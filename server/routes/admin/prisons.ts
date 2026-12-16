import { Router } from 'express'

import type { Services } from '../../services'
import requireAdminRole from '../../middleware/requireAdminRole'
import { logAdminWrite } from '../../middleware/auditPageView'
import {
  isNomisScreenState,
  NOMIS_PROPERTY_MODULES_TEXT,
  NomisScreenNotSetUpError,
  nomisStateSuccessMessage,
} from '../../utils/nomisSplash'

export default function adminPrisonsRoutes({
  auditService,
  prisonerPropertyService,
  prisonerService,
}: Services): Router {
  const router = Router()

  // Admin console: switch the property service on/off per prison. Not caseload-scoped - it is a
  // national rollout control gated on the admin role.
  router.get('/admin/prisons', requireAdminRole, async (req, res) => {
    const { username } = res.locals.user
    const search = typeof req.query.q === 'string' ? req.query.q.trim() : ''

    // The DPS active list drives one column; the NOMIS property-screen states (from prison-api) drive
    // the other. The NOMIS read degrades gracefully so a missing splash screen / role never 500s the page.
    const [agencies, nomisStates] = await Promise.all([
      prisonerPropertyService.getAllAgencies(username),
      prisonerService.getNomisScreenStates(username),
    ])
    const nomisScreenAvailable = nomisStates !== null

    const needle = search.toLowerCase()
    const filtered = (
      needle
        ? agencies.filter(
            agency => agency.name.toLowerCase().includes(needle) || agency.agencyId.toLowerCase().includes(needle),
          )
        : agencies
    ).map(agency => ({ ...agency, nomisState: nomisStates?.get(agency.agencyId) ?? 'NORMAL' }))

    return res.render('pages/admin/prisons', {
      agencies: filtered,
      search,
      nomisScreenAvailable,
      nomisModules: NOMIS_PROPERTY_MODULES_TEXT,
      activeCount: agencies.filter(agency => agency.active).length,
      totalCount: agencies.length,
      successMessage: req.flash('success')[0],
      errorMessage: req.flash('error')[0],
    })
  })

  router.post('/admin/prisons/:agencyId', requireAdminRole, async (req, res) => {
    const { username } = res.locals.user
    const agencyId = String(req.params.agencyId)
    const active = req.body.active === 'true'
    const name = typeof req.body.name === 'string' && req.body.name ? req.body.name : agencyId

    // No cache to clear: ActiveAgenciesService reads the active set live, so every pod picks the toggle
    // up on its next request rather than only the one that served this POST.
    await prisonerPropertyService.setAgencyActive(agencyId, active, username)
    await logAdminWrite(auditService, {
      action: 'EDIT_PRISON_ACTIVE_STATE',
      who: username,
      correlationId: req.id,
      subjectType: 'NOT_APPLICABLE',
      details: { agencyId, active },
    })
    req.flash('success', `Property is now switched ${active ? 'on' : 'off'} for ${name}.`)

    const params = new URLSearchParams()
    if (typeof req.body.q === 'string' && req.body.q) params.set('q', req.body.q)
    const query = params.toString()
    return res.redirect(`/admin/prisons${query ? `?${query}` : ''}`)
  })

  // Control the legacy NOMIS property screens (OIDMPCON and OIUPROPE, always together) for a prison:
  // show a warning, block them, or clear them. Independent of the DPS toggle above so the rollout steps stay explicit.
  router.post('/admin/prisons/:agencyId/nomis-screen', requireAdminRole, async (req, res) => {
    const { username } = res.locals.user
    const agencyId = String(req.params.agencyId)
    const name = typeof req.body.name === 'string' && req.body.name ? req.body.name : agencyId
    const { state } = req.body

    if (!isNomisScreenState(state)) {
      req.flash('error', 'Select a valid NOMIS property screen state.')
    } else {
      try {
        await prisonerService.setNomisScreenState(agencyId, state, username)
        await logAdminWrite(auditService, {
          action: 'EDIT_PRISON_NOMIS_SCREEN',
          who: username,
          correlationId: req.id,
          subjectType: 'NOT_APPLICABLE',
          details: { agencyId, state },
        })
        req.flash('success', nomisStateSuccessMessage(name, state))
      } catch (error) {
        if (error instanceof NomisScreenNotSetUpError) {
          req.flash(
            'error',
            `The NOMIS ${error.moduleName} splash screen has not been set up yet. Create it before changing prison access.`,
          )
        } else {
          throw error
        }
      }
    }

    const params = new URLSearchParams()
    if (typeof req.body.q === 'string' && req.body.q) params.set('q', req.body.q)
    const query = params.toString()
    return res.redirect(`/admin/prisons${query ? `?${query}` : ''}`)
  })

  return router
}
