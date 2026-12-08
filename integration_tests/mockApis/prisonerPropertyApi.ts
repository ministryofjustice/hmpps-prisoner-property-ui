import type { SuperAgentRequest } from 'superagent'
import { stubFor, stubPing } from './wiremock'
import type {
  Agency,
  AgencyStatus,
  LegacyCleanupJob,
  LegacyCleanupPreview,
  BoxLocation,
  PrisonerPropertyContainer,
  PrisonerPropertyGroup,
  PrisonPropertySummary,
  PrisonerTimelineItem,
  PropertyEvent,
  PropertyLocationAdmin,
} from '../../server/data/prisonerPropertyApiTypes'

export default {
  stubPing: (httpStatus = 200): SuperAgentRequest => stubPing('/prisoner-property-api', httpStatus),

  stubFindIncomingContainer: ({
    prisonerNumber = 'A1234BC',
    prisonId = 'MDI',
    sealNumber = undefined as string | undefined,
    containers = undefined as PrisonerPropertyContainer[] | undefined,
    errorCode = 'INCOMING_CONTAINER_NOT_FOUND',
    httpStatus = undefined as number | undefined,
    priority = 1,
  } = {}): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'GET',
        urlPath: '/prisoner-property-api/property-containers/incoming',
        queryParameters: {
          prisonerNumber: { equalTo: prisonerNumber },
          prisonId: { equalTo: prisonId },
          ...(sealNumber ? { sealNumber: { equalTo: sealNumber } } : {}),
        },
      },
      response: {
        status: httpStatus ?? (containers ? 200 : 404),
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: containers ?? { errorCode },
      },
    }),

  stubReceiveContainer: ({
    id = 'incoming',
    container = undefined as PrisonerPropertyContainer | undefined,
    httpStatus = 200,
  } = {}): SuperAgentRequest =>
    stubFor({
      request: { method: 'POST', urlPath: `/prisoner-property-api/property-containers/${id}/receive` },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: container ?? {},
      },
    }),

  stubGetPropertyForPrisoner: (
    {
      prisonerNumber = 'A1234BC',
      containers = [] as PrisonerPropertyContainer[],
      priority = undefined as number | undefined,
    } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'GET',
        urlPath: `/prisoner-property-api/property-containers/prisoner/${prisonerNumber}`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: containers,
      },
    }),

  stubGetPrisonProperty: (
    { prisonId = 'MDI', groups = [] as PrisonerPropertyGroup[], priority = undefined as number | undefined } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'GET',
        urlPath: `/prisoner-property-api/property-containers/prison/${prisonId}`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: {
          content: groups,
          totalElements: groups.length,
          totalPages: groups.length === 0 ? 0 : 1,
          number: 0,
          size: 20,
          numberOfElements: groups.length,
          first: true,
          last: true,
        },
      },
    }),

  stubGetPrisonPropertySummary: (
    {
      prisonId = 'MDI',
      summary = {
        availableStorageSpaces: 0,
        storedOnSite: 0,
        dueToTransferOut: 0,
        dueToBeReturned: 0,
        dueToBeDisposed: 0,
      } as PrisonPropertySummary,
      priority = undefined as number | undefined,
    } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'GET',
        urlPath: `/prisoner-property-api/property-containers/prison/${prisonId}/summary`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: summary,
      },
    }),

  stubGetContainerEvents: (
    { id = 'c1', events = [] as PropertyEvent[], priority = undefined as number | undefined } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'GET',
        urlPath: `/prisoner-property-api/property-containers/${id}/events`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: events,
      },
    }),

  stubGetPrisonerPropertyHistory: (
    {
      prisonerNumber = 'A1234BC',
      items = [] as PrisonerTimelineItem[],
      priority = undefined as number | undefined,
    } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'GET',
        urlPath: `/prisoner-property-api/property-containers/prisoner/${prisonerNumber}/events`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: items,
      },
    }),

  stubGetBoxLocations: (
    { prisonId = 'MDI', locations = [] as BoxLocation[], priority = undefined as number | undefined } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'GET',
        urlPath: `/prisoner-property-api/property-containers/prison/${prisonId}/box-locations`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: {
          content: locations,
          totalElements: locations.length,
          totalPages: locations.length === 0 ? 0 : 1,
          number: 0,
          size: 20,
          numberOfElements: locations.length,
          first: true,
          last: true,
        },
      },
    }),

  stubCreateContainer: (
    { container = undefined as PrisonerPropertyContainer | undefined, priority = undefined as number | undefined } = {},
    httpStatus = 201,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'POST',
        urlPath: `/prisoner-property-api/property-containers`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: container ?? {},
      },
    }),

  stubRemoveContainer: (
    {
      id = 'c1',
      container = undefined as PrisonerPropertyContainer | undefined,
      priority = undefined as number | undefined,
    } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'POST',
        urlPath: `/prisoner-property-api/property-containers/${id}/remove`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: container ?? {},
      },
    }),

  stubCombineContainers: (
    { container = undefined as PrisonerPropertyContainer | undefined, priority = undefined as number | undefined } = {},
    httpStatus = 201,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'POST',
        urlPath: `/prisoner-property-api/property-containers/combine`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: container ?? {},
      },
    }),

  stubUpdateContainer: (
    {
      id = 'c1',
      container = undefined as PrisonerPropertyContainer | undefined,
      priority = undefined as number | undefined,
    } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'PUT',
        urlPath: `/prisoner-property-api/property-containers/${id}`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: container ?? {},
      },
    }),

  // The read pages resolve which prisons are switched on in DPS from the public /info endpoint. Default
  // it to MDI (the default active caseload) so specs get the pre-active-prison-gate behaviour (writes
  // enabled); a spec can pass `activeAgencies: []` to exercise the NOMIS read-only banner.
  stubGetInfo: (
    { activeAgencies = ['MDI'] as string[], priority = undefined as number | undefined } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'GET',
        urlPath: `/prisoner-property-api/info`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: { activeAgencies },
      },
    }),

  stubGetActivePrisons: (
    { agencies = [] as Agency[], priority = undefined as number | undefined } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'GET',
        urlPath: '/prisoner-property-api/active-prisons',
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: agencies,
      },
    }),

  stubGetAllAgencies: (
    { agencies = [] as AgencyStatus[], priority = undefined as number | undefined } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'GET',
        urlPath: `/prisoner-property-api/active-agencies/all`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: agencies,
      },
    }),

  stubSetAgencyActive: (
    {
      agencyId = 'MDI',
      name = agencyId,
      active = true,
      priority = undefined,
    }: { agencyId?: string; name?: string; active?: boolean; priority?: number } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'PUT',
        urlPath: `/prisoner-property-api/active-agencies/${agencyId}`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: { agencyId, name, active },
      },
    }),

  stubPreviewLegacyCleanup: (
    {
      agencyId = 'LEI',
      preview = {} as Partial<LegacyCleanupPreview>,
      priority = undefined as number | undefined,
    } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'GET',
        urlPath: `/prisoner-property-api/active-agencies/${agencyId}/cleanup/preview`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: {
          prisonId: agencyId,
          retentionMonths: 13,
          cutoffDate: '2025-09-02',
          generatedAt: '2026-10-02T10:00:00',
          toRemove: { containers: 508, prisoners: 250 },
          toRemoveByReason: {
            RELEASED: { containers: 400, prisoners: 170 },
            DIED: { containers: 2, prisoners: 1 },
            ESCAPED: { containers: 10, prisoners: 9 },
            TRANSFERRED: { containers: 96, prisoners: 70 },
          },
          dueForReturnNow: { containers: 430, prisoners: 190 },
          dueForTransferOutNow: { containers: 120, prisoners: 85 },
          candidates: { containers: 1200, prisoners: 600 },
          ineligible: {
            OWNER_HERE: { containers: 600, prisoners: 300 },
            TOO_RECENT: { containers: 42, prisoners: 25 },
            CONFISCATED: { containers: 7, prisoners: 6 },
          },
          ageBands: [
            { label: '13 months to 2 years', fromMonths: 13, toMonths: 23, containers: 100 },
            { label: '2 to 5 years', fromMonths: 24, toMonths: 59, containers: 200 },
            { label: 'Over 5 years', fromMonths: 60, toMonths: null, containers: 208 },
          ],
          ...preview,
        },
      },
    }),

  stubStartLegacyCleanup: (
    { agencyId = 'LEI', job = {} as Partial<LegacyCleanupJob>, priority = undefined as number | undefined } = {},
    httpStatus = 202,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'POST',
        urlPath: `/prisoner-property-api/active-agencies/${agencyId}/cleanup`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody:
          httpStatus === 202
            ? { ...legacyCleanupJob(agencyId), ...job }
            : { status: httpStatus, userMessage: `A legacy clean-up is already in progress for ${agencyId}` },
      },
    }),

  stubGetLegacyCleanupJobs: (
    { agencyId = 'LEI', jobs = [] as LegacyCleanupJob[], priority = undefined as number | undefined } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'GET',
        urlPath: `/prisoner-property-api/active-agencies/${agencyId}/cleanup`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: jobs,
      },
    }),

  stubGetLegacyCleanupJob: (
    { job = {} as Partial<LegacyCleanupJob>, priority = undefined as number | undefined } = {},
    httpStatus = 200,
  ): SuperAgentRequest => {
    const body = { ...legacyCleanupJob(job.prisonId ?? 'LEI'), ...job }
    return stubFor({
      priority,
      request: {
        method: 'GET',
        urlPath: `/prisoner-property-api/active-agencies/cleanup/${body.id}`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: body,
      },
    })
  },

  stubGetPropertyLocations: (
    { prisonId = 'MDI', locations = [] as PropertyLocationAdmin[], priority = undefined as number | undefined } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'GET',
        urlPath: `/prisoner-property-api/property-locations/prison/${prisonId}`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: locations,
      },
    }),

  stubCreatePropertyLocation: (
    {
      prisonId = 'MDI',
      location = undefined as PropertyLocationAdmin | undefined,
      priority = undefined as number | undefined,
    } = {},
    httpStatus = 201,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'POST',
        urlPath: `/prisoner-property-api/property-locations/prison/${prisonId}`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: location,
      },
    }),

  stubUpdatePropertyLocation: (
    {
      id = 'loc-1',
      location = undefined as PropertyLocationAdmin | undefined,
      priority = undefined as number | undefined,
    } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'PUT',
        urlPath: `/prisoner-property-api/property-locations/${id}`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: location,
      },
    }),

  stubRemovePropertyLocation: (
    {
      id = 'loc-1',
      location = undefined as PropertyLocationAdmin | undefined,
      priority = undefined as number | undefined,
    } = {},
    httpStatus = 200,
  ): SuperAgentRequest =>
    stubFor({
      priority,
      request: {
        method: 'DELETE',
        urlPath: `/prisoner-property-api/property-locations/${id}`,
      },
      response: {
        status: httpStatus,
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        jsonBody: location,
      },
    }),
}

/** A freshly queued clean-up job, as the API returns it from POST. */
export const legacyCleanupJob = (prisonId = 'LEI'): LegacyCleanupJob => ({
  id: '0199aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee',
  prisonId,
  status: 'PENDING',
  cutoffDate: '2025-09-02',
  requestedBy: 'USER1',
  requestedAt: '2026-10-02T10:00:00',
  startTime: null,
  endTime: null,
  totalRecords: 508,
  processedRecords: 0,
  removedRecords: 0,
  returnedRecords: 0,
  transferredRecords: 0,
  skippedRecords: 0,
  failedRecords: 0,
})
