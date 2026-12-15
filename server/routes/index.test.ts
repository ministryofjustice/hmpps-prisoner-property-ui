import type { Express } from 'express'
import { Readable } from 'stream'
import request from 'supertest'
import { AuditService } from '@ministryofjustice/hmpps-audit-client'
import { appWithAllRoutes, flashProvider, user } from './testutils/appSetup'
import PrisonerPropertyService from '../services/prisonerPropertyService'
import PrisonerService from '../services/prisonerService'
import UserService from '../services/userService'
import ActiveAgenciesService from '../services/activeAgenciesService'
import type {
  BoxLocation,
  PrisonerPropertyContainer,
  PrisonerPropertyGroup,
  PrisonerTimelineItem,
  PropertyEvent,
  RestPage,
} from '../data/prisonerPropertyApiTypes'
import type { Prisoner } from '../data/prisonerSearchApiTypes'
import { NomisScreenNotSetUpError } from '../utils/nomisSplash'
import config from '../config'
import logger from '../../logger'

jest.mock('@ministryofjustice/hmpps-audit-client')
jest.mock('../services/prisonerPropertyService')
jest.mock('../services/prisonerService')
jest.mock('../services/userService')
jest.mock('../services/activeAgenciesService')

const auditService = new AuditService(null) as jest.Mocked<AuditService>
const prisonerPropertyService = new PrisonerPropertyService(null as never) as jest.Mocked<PrisonerPropertyService>
const prisonerService = new PrisonerService(null as never, null as never) as jest.Mocked<PrisonerService>
const userService = new UserService(null as never) as jest.Mocked<UserService>
const activeAgenciesService = new ActiveAgenciesService(null as never) as jest.Mocked<ActiveAgenciesService>

let app: Express

const emptyPage: RestPage<PrisonerPropertyGroup> = {
  content: [],
  totalElements: 0,
  totalPages: 0,
  number: 0,
  size: 20,
  numberOfElements: 0,
  first: true,
  last: true,
}

beforeEach(() => {
  app = appWithAllRoutes({
    services: { auditService, prisonerPropertyService, prisonerService, userService, activeAgenciesService },
    userSupplier: () => user,
  })
  auditService.logAuditEvent.mockResolvedValue(undefined)
  // Default every establishment to switched-on in DPS so existing behaviour (writes gated only on the
  // manage role) holds; the active-prison tests override this to false.
  activeAgenciesService.isPrisonActive.mockResolvedValue(true)
  prisonerPropertyService.getActivePrisons.mockResolvedValue([])
  // The list route always fetches the summary. Default it to null so existing tests render without the
  // bar; tests that assert the bar override this.
  prisonerPropertyService.getPrisonPropertySummary.mockResolvedValue(null as never)
  // Banner details default to a baseline prisoner so the property page renders; individual tests
  // override this to exercise the banner's establishment-dependent fields.
  prisonerService.getPrisonerDetails.mockResolvedValue(prisoner())
  // connect-flash always returns an array; the test harness mocks req.flash, so default it to empty.
  flashProvider.mockReturnValue([])
  // The history + container pages resolve acting-user names; default to none so they fall back to the
  // raw username. Tests that assert a resolved name override this.
  userService.getUserDisplayNames.mockResolvedValue(new Map())
  // The admin console reads NOMIS splash-screen states; default to an empty (all-Normal) map so it
  // renders. Tests that assert specific NOMIS states or the unavailable notice override this.
  prisonerService.getNomisScreenStates.mockResolvedValue(new Map())
})

afterEach(() => {
  jest.resetAllMocks()
})

describe('GET /', () => {
  it('renders the establishment property list for the active caseload', async () => {
    userService.getActiveCaseload.mockResolvedValue({
      activeCaseloadId: 'MDI',
      activeCaseloadName: 'Moorland (HMP & YOI)',
      caseloadIds: ['MDI'],
    })
    prisonerPropertyService.getPrisonProperty.mockResolvedValue({
      ...emptyPage,
      totalElements: 1,
      totalPages: 1,
      numberOfElements: 1,
      content: [
        {
          prisonerNumber: 'A1234BC',
          prisonerName: 'John Smith',
          prisonerCurrentPrisonId: 'LEI',
          prisonerCurrentPrisonName: 'Leeds (HMP)',
          containers: [
            {
              id: 'c1',
              prisonerNumber: 'A1234BC',
              prisonerName: 'John Smith',
              prisonId: 'MDI',
              prisonName: 'Moorland (HMP & YOI)',
              inPrisonersCurrentPrison: false,
              containerType: 'VALUABLES',
              currentSealNumber: 'SN8842K1',
              currentStatus: 'DISPOSAL_REQUIRED',
              currentLocation: null,
              currentLocationType: 'BRANSTON',
              locationDescription: null,
              proposedDisposalDate: null,
              removalOutcome: null,
              removalDate: null,
              createDateTime: '2026-06-01T10:00:00',
              lastUpdatedDateTime: '2026-07-15T10:00:00',
              createdByUserId: 'AUSER',
            },
          ],
        },
      ],
    })

    return request(app)
      .get('/')
      .expect('Content-Type', /html/)
      .expect(200)
      .expect(res => {
        // "Last updated" is when someone last changed the container, not when it was created (MAPB-989).
        expect(res.text).toContain('15/7/2026')
        expect(res.text).not.toContain('1/6/2026')
        // The heading is just "Prisoner property" - the establishment name is no longer appended (MAPB-642).
        expect(res.text).toContain('<h1 class="govuk-heading-xl govuk-!-margin-bottom-4">Prisoner property</h1>')
        expect(res.text).not.toContain('Moorland (HMP &amp; YOI)')
        expect(res.text).toContain('John Smith')
        expect(res.text).toContain('A1234BC')
        expect(res.text).toContain('SN8842K1')
        expect(res.text).toContain('Valuables')
        expect(res.text).toContain('Branston (offsite)')
        expect(res.text).toContain('Due for disposal')
        expect(prisonerPropertyService.getPrisonProperty).toHaveBeenCalledWith(
          'MDI',
          expect.objectContaining({ page: 0, size: 50 }),
          user.username,
        )
      })
  })

  it('renders one grouped row-set per prisoner: name, establishment and status', async () => {
    userService.getActiveCaseload.mockResolvedValue({
      activeCaseloadId: 'MDI',
      activeCaseloadName: 'Moorland (HMP & YOI)',
      caseloadIds: ['MDI'],
    })
    prisonerPropertyService.getPrisonProperty.mockResolvedValue({
      ...emptyPage,
      totalElements: 1,
      totalPages: 1,
      numberOfElements: 1,
      content: [
        {
          prisonerNumber: 'A1234BC',
          prisonerName: 'John Smith',
          prisonerCurrentPrisonId: 'LEI',
          prisonerCurrentPrisonName: 'Leeds (HMP)',
          containers: [
            {
              id: 'c1',
              prisonerNumber: 'A1234BC',
              prisonerName: 'John Smith',
              prisonId: 'MDI',
              prisonName: 'Moorland (HMP & YOI)',
              inPrisonersCurrentPrison: false,
              containerType: 'STANDARD',
              currentSealNumber: 'SN0001',
              currentStatus: 'STORED',
              currentLocation: null,
              currentLocationType: 'INTERNAL',
              locationDescription: 'Reception A1',
              proposedDisposalDate: null,
              removalOutcome: null,
              removalDate: null,
              createDateTime: '2026-06-01T10:00:00',
              lastUpdatedDateTime: '2026-06-01T10:00:00',
              createdByUserId: 'AUSER',
            },
            {
              id: 'c2',
              prisonerNumber: 'A1234BC',
              prisonerName: 'John Smith',
              prisonId: 'MDI',
              prisonName: 'Moorland (HMP & YOI)',
              inPrisonersCurrentPrison: false,
              containerType: 'VALUABLES',
              currentSealNumber: 'SN0002',
              currentStatus: 'DUE_FOR_TRANSFER_OUT',
              currentLocation: null,
              currentLocationType: 'INTERNAL',
              locationDescription: 'Reception A2',
              proposedDisposalDate: null,
              removalOutcome: null,
              removalDate: null,
              createDateTime: '2026-06-02T10:00:00',
              lastUpdatedDateTime: '2026-06-02T10:00:00',
              createdByUserId: 'AUSER',
            },
          ],
        },
      ],
    })

    return request(app)
      .get('/')
      .expect(200)
      .expect(res => {
        // The name/link + establishment are row-spanned, so they appear once for the two containers.
        expect(res.text.match(/href="\/prisoner\/A1234BC"/g)).toHaveLength(1)
        expect(res.text).toContain('Leeds (HMP)')
        expect(res.text).toContain('SN0001')
        expect(res.text).toContain('SN0002')
        expect(res.text).toContain('Due for transfer out')
        expect(res.text).toContain('rowspan="2"')
      })
  })

  it('hides the Manage link for removed containers but still renders the row (MAPB-642)', async () => {
    userService.getActiveCaseload.mockResolvedValue({
      activeCaseloadId: 'MDI',
      activeCaseloadName: 'Moorland (HMP & YOI)',
      caseloadIds: ['MDI'],
    })
    prisonerPropertyService.getPrisonProperty.mockResolvedValue({
      ...emptyPage,
      totalElements: 1,
      totalPages: 1,
      numberOfElements: 1,
      content: [
        {
          prisonerNumber: 'A1234BC',
          prisonerName: 'John Smith',
          prisonerCurrentPrisonId: 'MDI',
          prisonerCurrentPrisonName: 'Moorland (HMP & YOI)',
          containers: [
            {
              id: 'held',
              prisonerNumber: 'A1234BC',
              prisonerName: 'John Smith',
              prisonId: 'MDI',
              prisonName: 'Moorland (HMP & YOI)',
              inPrisonersCurrentPrison: true,
              containerType: 'STANDARD',
              currentSealNumber: 'SN0001',
              currentStatus: 'STORED',
              currentLocation: null,
              currentLocationType: 'INTERNAL',
              locationDescription: 'Reception A1',
              proposedDisposalDate: null,
              removalOutcome: null,
              removalDate: null,
              createDateTime: '2026-06-01T10:00:00',
              lastUpdatedDateTime: '2026-06-01T10:00:00',
              createdByUserId: 'AUSER',
            },
            {
              id: 'removed',
              prisonerNumber: 'A1234BC',
              prisonerName: 'John Smith',
              prisonId: 'MDI',
              prisonName: 'Moorland (HMP & YOI)',
              inPrisonersCurrentPrison: true,
              containerType: 'EXCESS',
              currentSealNumber: 'SN0002',
              currentStatus: 'DISPOSED',
              currentLocation: null,
              currentLocationType: 'INTERNAL',
              locationDescription: 'Reception A2',
              proposedDisposalDate: null,
              removalOutcome: 'DISPOSED',
              removalDate: '2026-06-05T10:00:00',
              createDateTime: '2026-06-02T10:00:00',
              lastUpdatedDateTime: '2026-06-02T10:00:00',
              createdByUserId: 'AUSER',
            },
          ],
        },
      ],
    })

    return request(manageApp())
      .get('/')
      .expect(200)
      .expect(res => {
        // Only the held container gets an action; the removed one must not (the routes 404 on it).
        expect(res.text.match(/data-qa="manage-link"/g)).toHaveLength(1)
        expect(res.text).toContain('change-container/held')
        expect(res.text).not.toContain('change-container/removed')
        // Removal is reached from the manage screen now, never straight from the list.
        expect(res.text).not.toContain('remove-container/')
        // The removed row itself still renders, with its Disposed status tag.
        expect(res.text).toContain('SN0002')
        expect(res.text).toContain('Disposed')
      })
  })

  it('hides the Manage link for property held at another establishment (MAPB-860)', async () => {
    userService.getActiveCaseload.mockResolvedValue({
      activeCaseloadId: 'MDI',
      activeCaseloadName: 'Moorland (HMP & YOI)',
      caseloadIds: ['MDI'],
    })
    prisonerPropertyService.getPrisonProperty.mockResolvedValue({
      ...emptyPage,
      totalElements: 1,
      totalPages: 1,
      numberOfElements: 1,
      content: [
        {
          prisonerNumber: 'A1234BC',
          prisonerName: 'John Smith',
          prisonerCurrentPrisonId: 'MDI',
          prisonerCurrentPrisonName: 'Moorland (HMP & YOI)',
          containers: [
            container({ id: 'here' }),
            // Still held at the prison the person came from, so it reads "Due for transfer in" here and
            // stays Leeds's to manage until this prison logs its arrival.
            container({
              id: 'elsewhere',
              prisonId: 'LEI',
              prisonName: 'Leeds (HMP)',
              inPrisonersCurrentPrison: false,
              currentSealNumber: 'SN0002',
              currentStatus: 'DUE_FOR_TRANSFER_OUT',
            }),
          ],
        },
      ],
    })

    return request(manageApp())
      .get('/')
      .expect(200)
      .expect(res => {
        expect(res.text.match(/data-qa="manage-link"/g)).toHaveLength(1)
        expect(res.text).toContain('change-container/here')
        expect(res.text).not.toContain('change-container/elsewhere')
        // The row itself still renders, tagged as incoming.
        expect(res.text).toContain('SN0002')
        expect(res.text).toContain('Due for transfer in')
      })
  })

  it('reads "Not entered" for a placeholder seal on the establishment list (MAPB-855)', async () => {
    userService.getActiveCaseload.mockResolvedValue({
      activeCaseloadId: 'MDI',
      activeCaseloadName: 'Moorland (HMP & YOI)',
      caseloadIds: ['MDI'],
    })
    prisonerPropertyService.getPrisonProperty.mockResolvedValue({
      ...emptyPage,
      totalElements: 1,
      totalPages: 1,
      numberOfElements: 1,
      content: [
        {
          prisonerNumber: 'A1234BC',
          prisonerName: 'John Smith',
          prisonerCurrentPrisonId: 'MDI',
          prisonerCurrentPrisonName: 'Moorland (HMP & YOI)',
          containers: [
            container({ id: 'here', prisonId: 'MDI', currentSealNumber: 'MISSING-111' }),
            container({
              id: 'incoming',
              prisonId: 'LEI',
              prisonName: 'Leeds (HMP)',
              inPrisonersCurrentPrison: false,
              currentSealNumber: 'MISSING-222',
            }),
          ],
        },
      ],
    })

    return request(app)
      .get('/')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Not entered')
        expect(res.text).not.toContain('MISSING-111')
        expect(res.text).toContain('MISSING-222')
      })
  })

  it('passes search and filters through to the service', async () => {
    userService.getActiveCaseload.mockResolvedValue({
      activeCaseloadId: 'MDI',
      activeCaseloadName: 'Moorland (HMP & YOI)',
      caseloadIds: ['MDI'],
    })
    prisonerPropertyService.getPrisonProperty.mockResolvedValue(emptyPage)

    return request(app)
      .get('/?q=A1234BC&containerType=STANDARD&status=STORED&status=RETURNED')
      .expect(200)
      .expect(() => {
        expect(prisonerPropertyService.getPrisonProperty).toHaveBeenCalledWith(
          'MDI',
          expect.objectContaining({
            query: 'A1234BC',
            containerType: ['STANDARD'],
            status: ['STORED', 'RETURNED'],
          }),
          user.username,
        )
      })
  })

  it('offers the "Property no longer held" filter by how the property left, ticking the chosen ones', async () => {
    userService.getActiveCaseload.mockResolvedValue({
      activeCaseloadId: 'MDI',
      activeCaseloadName: 'Moorland (HMP & YOI)',
      caseloadIds: ['MDI'],
    })
    prisonerPropertyService.getPrisonProperty.mockResolvedValue(emptyPage)

    return request(app)
      .get('/?status=DISPOSED&status=REMOVED')
      .expect(200)
      .expect(res => {
        expect(prisonerPropertyService.getPrisonProperty).toHaveBeenCalledWith(
          'MDI',
          expect.objectContaining({ status: ['DISPOSED', 'REMOVED'] }),
          user.username,
        )
        const filter = res.text.slice(res.text.indexOf('Property no longer held'))
        const labels = ['Returned', 'Disposed', 'Transferred out', 'Created in error', 'Removed']
        labels.reduce((from, label) => {
          const at = filter.indexOf(label, from)
          expect(at).toBeGreaterThan(from)
          return at
        }, 0)
        expect(res.text).toMatch(/id="noLongerHeld-2" name="status" type="checkbox" value="DISPOSED" checked/)
        expect(res.text).toMatch(/id="noLongerHeld-5" name="status" type="checkbox" value="REMOVED" checked/)
        expect(res.text).toMatch(/id="noLongerHeld" name="status" type="checkbox" value="RETURNED">/)
        expect(res.text).not.toContain('Removed, returned or disposed of')
        expect(res.text).toContain('No longer held: Disposed')
        expect(res.text).toContain('No records found for the selected filter.')
        expect(res.text).not.toContain('No property containers found.')
      })
  })

  it('maps the "Due for transfer in" filter to dueForTransferIn, not a status', async () => {
    userService.getActiveCaseload.mockResolvedValue({
      activeCaseloadId: 'MDI',
      activeCaseloadName: 'Moorland (HMP & YOI)',
      caseloadIds: ['MDI'],
    })
    prisonerPropertyService.getPrisonProperty.mockResolvedValue(emptyPage)

    return request(app)
      .get('/?status=DUE_FOR_TRANSFER_IN&status=DUE_FOR_RETURN')
      .expect(200)
      .expect(() => {
        expect(prisonerPropertyService.getPrisonProperty).toHaveBeenCalledWith(
          'MDI',
          expect.objectContaining({
            status: ['DUE_FOR_RETURN'],
            dueForTransferIn: true,
          }),
          user.username,
        )
      })
  })

  it('renders an uppercase prisoner name in title case', async () => {
    userService.getActiveCaseload.mockResolvedValue({
      activeCaseloadId: 'MDI',
      activeCaseloadName: 'Moorland (HMP & YOI)',
      caseloadIds: ['MDI'],
    })
    prisonerPropertyService.getPrisonProperty.mockResolvedValue({
      ...emptyPage,
      totalElements: 1,
      totalPages: 1,
      numberOfElements: 1,
      content: [
        {
          prisonerNumber: 'A1234BC',
          prisonerName: 'JOHN SMITH',
          prisonerCurrentPrisonId: 'MDI',
          prisonerCurrentPrisonName: 'Moorland (HMP & YOI)',
          containers: [container({ prisonerName: 'JOHN SMITH' })],
        },
      ],
    })

    return request(app)
      .get('/')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('John Smith')
        expect(res.text).not.toContain('JOHN SMITH')
      })
  })

  it('shows the no-caseload page and does not call the property API when there is no active caseload', async () => {
    userService.getActiveCaseload.mockResolvedValue({
      activeCaseloadId: null,
      activeCaseloadName: null,
      caseloadIds: [],
    })

    return request(app)
      .get('/')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('You do not have an active caseload')
        expect(prisonerPropertyService.getPrisonProperty).not.toHaveBeenCalled()
      })
  })

  it('renders the summary tiles when the summary service returns counts', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPrisonProperty.mockResolvedValue(emptyPage)
    prisonerPropertyService.getPrisonPropertySummary.mockResolvedValue({
      availableStorageSpaces: 150,
      storedOnSite: 3000,
      dueToTransferOut: 80,
      dueToBeReturned: 0,
      dueToBeDisposed: 40,
    })

    return request(app)
      .get('/')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Available storage spaces on site')
        expect(res.text).toContain('150')
        expect(res.text).toContain('Containers stored on site')
        // counts over 999 take a comma separator
        expect(res.text).toContain('3,000')
        expect(res.text).not.toContain('>3000<')
        expect(res.text).toContain('Containers due to be transferred out')
        expect(res.text).toContain('Containers due to be disposed of')
        expect(prisonerPropertyService.getPrisonPropertySummary).toHaveBeenCalledWith('MDI', user.username)
      })
  })

  it('still renders the list (without the summary bar) when the summary fetch fails', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPrisonProperty.mockResolvedValue(emptyPage)
    prisonerPropertyService.getPrisonPropertySummary.mockRejectedValue(new Error('not deployed yet'))

    return request(app)
      .get('/')
      .expect(200)
      .expect(res => {
        expect(res.text).not.toContain('data-qa="property-summary"')
        expect(res.text).toContain('No property containers found.')
      })
  })

  it('describes a mid-move prisoner in the establishment column', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPrisonProperty.mockResolvedValue({
      ...emptyPage,
      totalElements: 1,
      totalPages: 1,
      numberOfElements: 1,
      content: [
        {
          prisonerNumber: 'A1234BC',
          prisonerName: 'John Smith',
          prisonerCurrentPrisonId: null,
          prisonerCurrentPrisonName: null,
          prisonerMovementStatus: 'IN_TRANSIT',
          containers: [container({})],
        },
      ],
    })

    return request(app)
      .get('/')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Transferring')
      })
  })

  describe('showing which filters are applied', () => {
    beforeEach(() => {
      withActiveCaseload()
      prisonerPropertyService.getPrisonProperty.mockResolvedValue(emptyPage)
    })

    it('names the applied filters above the collapsed filter section, each removable', async () => {
      // Without this the page gives no sign it is filtered - the filters are collapsed, and since they
      // persist between visits they are not always ones the user set in this sitting.
      return request(app)
        .get('/?containerType=STANDARD&status=DUE_FOR_RETURN')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Selected filters')
          expect(res.text).toContain('Type: Standard')
          expect(res.text).toContain('Status: Due for return')
          // Each tag drops just its own filter.
          expect(res.text).toContain('href="/?status=DUE_FOR_RETURN"')
          expect(res.text).toContain('href="/?containerType=STANDARD"')
        })
    })

    it('offers property that requires review as a status filter and passes it to the API (MAPB-849)', async () => {
      await request(app)
        .get('/?status=REVIEW_REQUIRED')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('value="REVIEW_REQUIRED" checked')
          expect(res.text).toContain('Status: Property requires review')
        })

      expect(prisonerPropertyService.getPrisonProperty).toHaveBeenCalledWith(
        'MDI',
        expect.objectContaining({ status: ['REVIEW_REQUIRED'] }),
        user.username,
      )
    })

    it('offers stored property as a status filter and passes it to the API with the search (MAPB-1053)', async () => {
      await request(app)
        .get('/?q=174&status=STORED')
        .expect(200)
        .expect(res => {
          expect(res.text).toMatch(/id="status" name="status" type="checkbox" value="STORED" checked/)
          expect(res.text).toContain('Status: Stored')
          expect(res.text).toContain('href="/?q=174"')
        })

      expect(prisonerPropertyService.getPrisonProperty).toHaveBeenCalledWith(
        'MDI',
        expect.objectContaining({ query: '174', status: ['STORED'] }),
        user.username,
      )
    })

    it('says nothing when the list is not filtered', async () => {
      return request(app)
        .get('/')
        .expect(200)
        .expect(res => {
          expect(res.text).not.toContain('Selected filters')
        })
    })

    it('shows filters restored from a previous visit, which is the case it exists for', async () => {
      const agent = request.agent(app)
      await agent.get('/?status=DUE_FOR_RETURN').expect(200)

      return agent
        .get('/')
        .expect(302)
        .expect('Location', '/?status=DUE_FOR_RETURN')
        .then(() =>
          agent
            .get('/?status=DUE_FOR_RETURN')
            .expect(200)
            .expect(res => expect(res.text).toContain('Status: Due for return')),
        )
    })
  })

  // Staff working through a filtered list open a prisoner from it on every row, so the filters have to
  // survive the round trip. These need request.agent, which carries the session cookie - a bare request()
  // gets a fresh jar each call and would never see anything remembered.
  describe('remembering the search and filters', () => {
    beforeEach(() => {
      withActiveCaseload()
      prisonerPropertyService.getPrisonProperty.mockResolvedValue(emptyPage)
    })

    it('restores the last search and filters when returning to a bare list URL', async () => {
      const agent = request.agent(app)
      await agent.get('/?q=A1234BC&status=DUE_FOR_RETURN&status=CREATED_IN_ERROR').expect(200)

      return agent.get('/').expect(302).expect('Location', '/?q=A1234BC&status=DUE_FOR_RETURN&status=CREATED_IN_ERROR')
    })

    it('restores the page, so returning does not lose your place in a long list', async () => {
      const agent = request.agent(app)
      await agent.get('/?q=A1234BC&page=3').expect(200)

      return agent.get('/').expect(302).expect('Location', '/?q=A1234BC&page=3')
    })

    it('renders normally when there is nothing remembered', async () => {
      const agent = request.agent(app)

      return agent.get('/').expect(200)
    })

    it('lets an explicit query win over what was remembered', async () => {
      const agent = request.agent(app)
      await agent.get('/?q=A1234BC').expect(200)

      // A bookmarked or shared link must show what it says, not what this user last looked at.
      return agent
        .get('/?q=B5678CD')
        .expect(200)
        .expect(() => {
          expect(prisonerPropertyService.getPrisonProperty).toHaveBeenLastCalledWith(
            'MDI',
            expect.objectContaining({ query: 'B5678CD' }),
            user.username,
          )
        })
    })

    it('forgets everything when the clear links are followed', async () => {
      const agent = request.agent(app)
      await agent.get('/?q=A1234BC&status=DUE_FOR_RETURN').expect(200)

      await agent.get('/?clear=1').expect(302).expect('Location', '/')

      // The clear links point at ?clear=1 precisely because a bare "/" now means "restore what I had".
      return agent.get('/').expect(200)
    })

    it('forgets everything when the filters are re-applied with nothing ticked', async () => {
      const agent = request.agent(app)
      await agent.get('/?q=A1234BC').expect(200)
      await agent.get('/?q=').expect(200)

      return agent.get('/').expect(200)
    })

    it('does not apply one establishment’s filters after switching caseload', async () => {
      const agent = request.agent(app)
      await agent.get('/?q=A1234BC').expect(200)

      userService.getActiveCaseload.mockResolvedValue({
        activeCaseloadId: 'LEI',
        activeCaseloadName: 'Leeds (HMP)',
        caseloadIds: ['LEI'],
      })

      return agent.get('/').expect(200)
    })
  })
})

const container = (overrides: Partial<PrisonerPropertyContainer>): PrisonerPropertyContainer => ({
  id: 'c1',
  prisonerNumber: 'A1234BC',
  prisonerName: 'John Smith',
  prisonId: 'MDI',
  prisonName: 'Moorland (HMP & YOI)',
  inPrisonersCurrentPrison: true,
  containerType: 'STANDARD',
  currentSealNumber: 'SN0001',
  currentStatus: 'STORED',
  currentLocation: null,
  currentLocationType: 'INTERNAL',
  locationDescription: 'Reception A1',
  proposedDisposalDate: null,
  removalOutcome: null,
  removalDate: null,
  createDateTime: '2026-06-01T10:00:00',
  lastUpdatedDateTime: '2026-06-01T10:00:00',
  createdByUserId: 'AUSER',
  ...overrides,
})

const prisoner = (overrides: Partial<Prisoner> = {}): Prisoner => ({
  prisonerNumber: 'A1234BC',
  firstName: 'John',
  lastName: 'Smith',
  dateOfBirth: '2001-01-01',
  prisonId: 'MDI',
  prisonName: 'Moorland (HMP & YOI)',
  cellLocation: 'F-3-042',
  status: 'ACTIVE IN',
  ...overrides,
})

const withActiveCaseload = () =>
  userService.getActiveCaseload.mockResolvedValue({
    activeCaseloadId: 'MDI',
    activeCaseloadName: 'Moorland (HMP & YOI)',
    caseloadIds: ['MDI'],
  })

describe('GET /prisoner/:prisonerNumber', () => {
  it('variant A (prisoner here): splits property in this establishment from property due to transfer in', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ id: 'c1', prisonId: 'MDI', prisonerCurrentPrisonId: 'MDI', currentSealNumber: 'SN0001' }),
      container({
        id: 'c2',
        prisonId: 'LEI',
        prisonName: 'Leeds (HMP)',
        prisonerCurrentPrisonId: 'MDI',
        inPrisonersCurrentPrison: false,
        currentSealNumber: 'SN0002',
        containerType: 'VALUABLES',
        currentStatus: 'DUE_FOR_TRANSFER_OUT',
      }),
    ])

    return request(app)
      .get('/prisoner/A1234BC')
      .expect('Content-Type', /html/)
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('John Smith')
        expect(res.text).toContain('A1234BC')
        expect(res.text).toContain('Property in this establishment')
        expect(res.text).toContain('SN0001')
        expect(res.text).toContain('Stored')
        expect(res.text).toContain('Property due to be transferred in')
        expect(res.text).toContain('SN0002')
        expect(res.text).toContain('Leeds (HMP)')
        expect(res.text).toContain('Due for transfer in')
        expect(res.text).not.toContain('no longer in this establishment')
        expect(prisonerPropertyService.getPropertyForPrisoner).toHaveBeenCalledWith('A1234BC', user.username)
      })
  })

  it('shows property transferred out to here but not yet logged as In transit, and not editable', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({
        id: 'c9',
        prisonId: 'LEI',
        prisonName: 'Leeds (HMP)',
        prisonerCurrentPrisonId: 'MDI',
        inPrisonersCurrentPrison: false,
        currentSealNumber: 'SNTRANSIT',
        currentStatus: 'TRANSFER',
        removalOutcome: 'TRANSFERRED',
        receivingPrisonId: 'MDI',
      }),
    ])

    return request(manageApp())
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Property due to be transferred in')
        expect(res.text).toContain('SNTRANSIT')
        expect(res.text).toContain('In transit')
        // it has not arrived in storage here, so it is not listed as held here and offers no actions
        expect(res.text).not.toContain('Stored')
        expect(res.text).not.toContain('/change-container/c9')
        expect(res.text).not.toContain('/remove-container/c9')
      })
  })

  it('reads "Not entered" for a placeholder seal, but keeps it quotable on incoming property (MAPB-855)', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ id: 'here', prisonId: 'MDI', currentSealNumber: 'MISSING-111' }),
      container({
        id: 'incoming',
        prisonId: 'LEI',
        prisonName: 'Leeds (HMP)',
        inPrisonersCurrentPrison: false,
        currentSealNumber: 'MISSING-222',
      }),
    ])

    return request(app)
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Not entered')
        expect(res.text).not.toContain('MISSING-111')
        // Incoming property keeps its stored seal: this is what staff quote as the previous seal number when
        // they log its arrival, and it is matched against the stored string.
        expect(res.text).toContain('MISSING-222')
      })
  })

  it('variant B (prisoner has left): warns, shows Due for transfer out and the prisoner establishment', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({
        id: 'c1',
        prisonId: 'MDI',
        prisonerCurrentPrisonId: 'IWI',
        prisonerCurrentPrisonName: 'Isle of Wight (HMP)',
        inPrisonersCurrentPrison: false,
        currentSealNumber: 'SN0003',
        currentStatus: 'DUE_FOR_TRANSFER_OUT',
      }),
    ])

    return request(app)
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('no longer in this establishment')
        expect(res.text).toContain('Property in this establishment')
        expect(res.text).toContain('SN0003')
        expect(res.text).toContain('Due for transfer out')
        expect(res.text).toContain('Isle of Wight (HMP)')
        // the prisoner is not here, so nothing is due to transfer in
        expect(res.text).not.toContain('Property due to be transferred in')
      })
  })

  it('renders the prisoner name in title case in the heading and the establishment from prisoner-search', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ prisonerName: 'JOHN SMITH' })])
    prisonerService.getPrisonerDetails.mockResolvedValue(prisoner({ prisonName: 'Isle of Wight (HMP)' }))

    return request(app)
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('John Smith')
        expect(res.text).not.toContain('JOHN SMITH')
        // establishment on the banner comes from prisoner-search
        expect(res.text).toContain('Isle of Wight (HMP)')
      })
  })

  it('shows an empty state when the prisoner has no property', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([])

    return request(app)
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('No property found for this person')
      })
  })

  it('shows the no-caseload page and does not call the property API when there is no active caseload', async () => {
    userService.getActiveCaseload.mockResolvedValue({
      activeCaseloadId: null,
      activeCaseloadName: null,
      caseloadIds: [],
    })

    return request(app)
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('You do not have an active caseload')
        expect(prisonerPropertyService.getPropertyForPrisoner).not.toHaveBeenCalled()
      })
  })

  it('returns 404 for an invalid prisoner number', async () => {
    withActiveCaseload()

    return request(app)
      .get('/prisoner/not-a-number')
      .expect(404)
      .expect(() => {
        expect(prisonerPropertyService.getPropertyForPrisoner).not.toHaveBeenCalled()
      })
  })

  it('renders the prisoner banner with cell number and status when the prisoner is in this establishment', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerService.getPrisonerDetails.mockResolvedValue(
      prisoner({ prisonId: 'MDI', cellLocation: 'F-3-042', status: 'ACTIVE IN', dateOfBirth: '2001-01-01' }),
    )

    return request(app)
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(prisonerService.getPrisonerDetails).toHaveBeenCalledWith('A1234BC', user.username)
        // name in "Lastname, Firstname" order, linking to the DPS profile
        expect(res.text).toContain('Smith, John')
        expect(res.text).toContain('/prisoner/A1234BC"')
        // dates of birth are written in full, per MOJ guidance
        expect(res.text).toContain('1 January 2001')
        expect(res.text).toContain('Cell number')
        expect(res.text).toContain('F-3-042')
        expect(res.text).toContain('ACTIVE IN')
        expect(res.text).toContain('/prisoner/A1234BC/image')
      })
  })

  it('omits cell number and status from the banner when the prisoner is not in this establishment', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerService.getPrisonerDetails.mockResolvedValue(
      prisoner({ prisonId: 'LEI', cellLocation: 'A-1-001', status: 'ACTIVE OUT' }),
    )

    return request(app)
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Smith, John')
        expect(res.text).not.toContain('Cell number')
        expect(res.text).not.toContain('A-1-001')
        expect(res.text).not.toContain('ACTIVE OUT')
      })
  })

  it('still renders the page with a fallback banner when prisoner-search is unavailable', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ prisonerName: 'John Smith' })])
    prisonerService.getPrisonerDetails.mockRejectedValue(new Error('prisoner-search down'))

    return request(app)
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('data-qa="prisoner-banner"')
        expect(res.text).toContain('John Smith')
        expect(res.text).not.toContain('Cell number')
      })
  })
})

describe('GET /prisoner/:prisonerNumber - property left behind in transit (MAPB-861)', () => {
  it('lists property at the establishment the person left, read-only', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({
        id: 'atLeeds',
        prisonId: 'LEI',
        prisonName: 'Leeds (HMP)',
        inPrisonersCurrentPrison: false,
        currentSealNumber: 'SN-LEEDS',
        prisonerCurrentPrisonId: 'TRN',
        prisonerMovementStatus: 'IN_TRANSIT',
      }),
    ])

    return request(manageApp())
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('data-qa="in-transit-property"')
        expect(res.text).toContain('Property at another establishment')
        expect(res.text).toContain('SN-LEEDS')
        expect(res.text).toContain('Leeds (HMP)')
        // Nobody knows where the person is going, so it is not claimed as incoming and cannot be acted on.
        expect(res.text).not.toContain('data-qa="due-transfer-in"')
        expect(res.text).not.toContain('data-qa="manage-link"')
        expect(res.text).not.toContain('/change-container/atLeeds')
        // ...and it is not mistaken for having no property at all
        expect(res.text).not.toContain('data-qa="no-results"')
      })
  })

  it('does not list it once the person is in an establishment', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({
        id: 'atLeeds',
        prisonId: 'LEI',
        prisonName: 'Leeds (HMP)',
        inPrisonersCurrentPrison: false,
        prisonerCurrentPrisonId: 'MDI',
        prisonerMovementStatus: 'IN_ESTABLISHMENT',
      }),
    ])

    return request(manageApp())
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).not.toContain('data-qa="in-transit-property"')
        // The existing rule takes over: their owner is here, so it really is due to transfer in.
        expect(res.text).toContain('data-qa="due-transfer-in"')
      })
  })
})

describe('GET /prisoner/:prisonerNumber/image', () => {
  it('streams the prisoner image from prison-api', async () => {
    withActiveCaseload()
    prisonerService.getPrisonerImage.mockResolvedValue(Readable.from(['image-bytes']))

    return request(app)
      .get('/prisoner/A1234BC/image')
      .expect(200)
      .expect('Content-Type', /image\/jpeg/)
      .expect(res => {
        expect(prisonerService.getPrisonerImage).toHaveBeenCalledWith('A1234BC', user.username)
        expect(res.body.toString()).toContain('image-bytes')
      })
  })

  it('redirects to the placeholder when no image is available', async () => {
    withActiveCaseload()
    prisonerService.getPrisonerImage.mockRejectedValue(new Error('404 Not Found'))

    return request(app)
      .get('/prisoner/A1234BC/image')
      .expect(302)
      .expect('Location', '/assets/images/prisoner-image-withheld.svg')
  })

  it('returns 404 for an invalid prisoner number', async () => {
    withActiveCaseload()
    return request(app)
      .get('/prisoner/not-a-number/image')
      .expect(404)
      .expect(() => {
        expect(prisonerService.getPrisonerImage).not.toHaveBeenCalled()
      })
  })
})

const event = (overrides: Partial<PropertyEvent>): PropertyEvent => ({
  id: 'e1',
  eventType: 'CREATED_SEALED',
  eventDateTime: '2026-06-01T10:00:00',
  eventUserId: 'AUSER',
  sealNumber: null,
  fromInternalLocationId: null,
  toInternalLocationId: null,
  toStorageLocationType: null,
  fromPrisonId: null,
  fromPrisonName: null,
  toPrisonId: null,
  toPrisonName: null,
  containerType: 'STANDARD',
  previousContainerType: null,
  eventDate: null,
  relatedContainerId: null,
  relatedContainerSealNumber: null,
  ...overrides,
})

const timelineItem = (overrides: Partial<PrisonerTimelineItem> = {}): PrisonerTimelineItem => ({
  itemType: 'CONTAINER_EVENT',
  movementKind: null,
  propertySystem: null,
  eventId: 'e1',
  eventType: 'CREATED_SEALED',
  eventStatus: 'STORED',
  eventDateTime: '2026-06-01T10:00:00',
  eventDate: null,
  eventUserId: 'AUSER',
  systemGenerated: false,
  prisonerName: null,
  actingEstablishmentName: 'Leeds (HMP)',
  fromPrisonName: null,
  toPrisonName: null,
  toStorageLocationType: null,
  sealNumber: 'SN0001',
  relatedContainerId: null,
  relatedContainerSealNumber: null,
  containerId: 'c1',
  containerType: 'STANDARD',
  previousContainerType: null,
  containerSealNumber: 'SN0001',
  containerStatus: 'STORED',
  containerLocationDescription: 'Reception A1',
  ...overrides,
})

describe('GET /prisoner/:prisonerNumber/history', () => {
  it('renders the whole-property timeline with tabs, tags, bylines and audits the view', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ prisonerName: 'John Smith' })])
    prisonerPropertyService.getPrisonerPropertyHistory.mockResolvedValue([
      timelineItem({
        itemType: 'PRISONER_MOVEMENT',
        movementKind: 'ADMISSION',
        eventType: null,
        eventStatus: null,
        systemGenerated: true,
        prisonerName: 'JOHN SMITH',
        actingEstablishmentName: 'Moorland (HMP & YOI)',
        toPrisonName: 'Moorland (HMP & YOI)',
        sealNumber: null,
        containerId: null,
      }),
      timelineItem({
        eventId: 'e2',
        eventType: 'TRANSFERRED',
        eventStatus: 'TRANSFER',
        toPrisonName: 'Moorland (HMP & YOI)',
      }),
    ])

    return request(app)
      .get('/prisoner/A1234BC/history')
      .expect('Content-Type', /html/)
      .expect(200)
      .expect(res => {
        // the shared header with the two tabs, the history tab current
        expect(res.text).toContain('data-qa="tab-property"')
        expect(res.text).toContain('data-qa="tab-history"')
        expect(res.text).toContain('data-qa="property-timeline"')
        // a container event line + status tag + byline
        expect(res.text).toContain('Property container SN0001 transferred out to Moorland (HMP &amp; YOI)')
        expect(res.text).toContain('Transferred out')
        expect(res.text).toContain('by AUSER, Leeds (HMP)')
        // the prisoner movement line
        expect(res.text).toContain('Admitted to Moorland (HMP &amp; YOI)')
        // the expandable container details + link
        expect(res.text).toContain('Property container details')
        expect(res.text).toContain('/prisoner/A1234BC/container/c1')
        // the NOMIS-migration note was removed - the per-prison DPS-first-used marker says this instead
        expect(res.text).not.toContain('History events before')
        expect(prisonerPropertyService.getPrisonerPropertyHistory).toHaveBeenCalledWith('A1234BC', user.username)
      })
  })

  it('resolves the acting user to their name in the byline', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.getPrisonerPropertyHistory.mockResolvedValue([
      timelineItem({ eventType: 'TRANSFERRED', eventStatus: 'TRANSFER', eventUserId: 'AUSER' }),
    ])
    userService.getUserDisplayNames.mockResolvedValue(new Map([['AUSER', 'John Doe']]))

    return request(app)
      .get('/prisoner/A1234BC/history')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('by John Doe, Leeds (HMP)')
        expect(res.text).not.toContain('by AUSER')
        expect(userService.getUserDisplayNames).toHaveBeenCalledWith(['AUSER'], user.username)
      })
  })

  it('shows an empty state when the prisoner has no history', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.getPrisonerPropertyHistory.mockResolvedValue([])

    return request(app)
      .get('/prisoner/A1234BC/history')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('No property history is available for this person.')
      })
  })

  it('shows the no-caseload page and calls no APIs when there is no active caseload', async () => {
    userService.getActiveCaseload.mockResolvedValue({
      activeCaseloadId: null,
      activeCaseloadName: null,
      caseloadIds: [],
    })

    return request(app)
      .get('/prisoner/A1234BC/history')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('You do not have an active caseload')
        expect(prisonerPropertyService.getPrisonerPropertyHistory).not.toHaveBeenCalled()
      })
  })

  it('returns 404 for an invalid prisoner number', async () => {
    withActiveCaseload()

    return request(app)
      .get('/prisoner/not-a-number/history')
      .expect(404)
      .expect(() => {
        expect(prisonerPropertyService.getPrisonerPropertyHistory).not.toHaveBeenCalled()
      })
  })
})

describe('GET /prisoner/:prisonerNumber/returned', () => {
  it('lists the returned/transferred property with tabs and status tags, and audits the view', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ id: 'active', currentSealNumber: 'ACTIVE1', removalOutcome: null }),
      container({ id: 'combined', currentSealNumber: 'COMB1', removalOutcome: 'COMBINED', currentStatus: 'COMBINED' }),
      container({
        id: 'returned',
        currentSealNumber: 'RET1',
        prisonName: 'Leeds (HMP)',
        containerType: 'STANDARD',
        removalOutcome: 'RETURNED',
        currentStatus: 'RETURNED',
        removalDate: '2026-06-10',
      }),
      container({
        id: 'transferred',
        currentSealNumber: 'TR1',
        removalOutcome: 'TRANSFERRED',
        currentStatus: 'TRANSFER',
        removalDate: '2026-06-20',
      }),
    ])

    return request(app)
      .get('/prisoner/A1234BC/returned')
      .expect('Content-Type', /html/)
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('data-qa="tab-property"')
        expect(res.text).toContain('data-qa="tab-history"')
        expect(res.text).toContain('data-qa="tab-returned"')
        expect(res.text).toContain('data-qa="returned-list"')
        // the returned and transferred containers appear with their status tags
        expect(res.text).toContain('RET1')
        expect(res.text).toContain('Returned')
        expect(res.text).toContain('TR1')
        expect(res.text).toContain('Transferred out')
        // active and combined property are not listed here
        expect(res.text).not.toContain('ACTIVE1')
        expect(res.text).not.toContain('COMB1')
        expect(prisonerPropertyService.getPropertyForPrisoner).toHaveBeenCalledWith('A1234BC', user.username)
      })
  })

  it('shows an empty state when the prisoner has no returned or transferred property', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ removalOutcome: null })])

    return request(app)
      .get('/prisoner/A1234BC/returned')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('No returned or transferred property for this person.')
      })
  })

  it('shows the no-caseload page and calls no APIs when there is no active caseload', async () => {
    userService.getActiveCaseload.mockResolvedValue({
      activeCaseloadId: null,
      activeCaseloadName: null,
      caseloadIds: [],
    })

    return request(app)
      .get('/prisoner/A1234BC/returned')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('You do not have an active caseload')
        expect(prisonerPropertyService.getPropertyForPrisoner).not.toHaveBeenCalled()
      })
  })

  it('returns 404 for an invalid prisoner number', async () => {
    withActiveCaseload()

    return request(app)
      .get('/prisoner/not-a-number/returned')
      .expect(404)
      .expect(() => {
        expect(prisonerPropertyService.getPropertyForPrisoner).not.toHaveBeenCalled()
      })
  })
})

// The profile's Property card links here with ?returnToService=prisonerProfile. These need request.agent, which
// carries the session cookie, as the visit is remembered across the person tabs.
describe('Breadcrumb back to the prisoner profile (MAPB-1055)', () => {
  const profileCrumb = /<a [^>]*data-qa="breadcrumb-profile"/
  const listCrumb = /<a class="govuk-breadcrumbs__link" href="\/">Prisoner property<\/a>/

  beforeEach(() => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.getPrisonerPropertyHistory.mockResolvedValue([])
    prisonerPropertyService.getPrisonProperty.mockResolvedValue(emptyPage)
  })

  it('leads back to the prisoner profile when the user came from it', async () => {
    return request(app)
      .get('/prisoner/A1234BC?returnToService=prisonerProfile')
      .expect(200)
      .expect(res => {
        expect(res.text).toMatch(profileCrumb)
        expect(res.text).toMatch(/data-qa="breadcrumb-profile">Smith, John<\/a>/)
        expect(res.text).toMatch(/href="[^"]*\/prisoner\/A1234BC"\s+data-qa="breadcrumb-profile"/)
        expect(res.text).not.toMatch(listCrumb)
      })
  })

  it('keeps leading back to the profile on every person tab', async () => {
    const agent = request.agent(app)
    await agent.get('/prisoner/A1234BC?returnToService=prisonerProfile').expect(200)

    for (const path of ['/prisoner/A1234BC/history', '/prisoner/A1234BC/returned', '/prisoner/A1234BC']) {
      // eslint-disable-next-line no-await-in-loop
      await agent
        .get(path)
        .expect(200)
        .expect(res => {
          expect(res.text).toMatch(profileCrumb)
          expect(res.text).not.toMatch(listCrumb)
        })
    }
  })

  it('keeps the usual breadcrumb for someone who came from the establishment list', async () => {
    return request(app)
      .get('/prisoner/A1234BC/history')
      .expect(200)
      .expect(res => {
        expect(res.text).toMatch(listCrumb)
        expect(res.text).not.toMatch(profileCrumb)
      })
  })

  it('goes back to the usual breadcrumb once the establishment list is opened', async () => {
    const agent = request.agent(app)
    await agent.get('/prisoner/A1234BC?returnToService=prisonerProfile').expect(200)
    await agent.get('/').expect(200)

    return agent
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toMatch(listCrumb)
        expect(res.text).not.toMatch(profileCrumb)
      })
  })

  it('does not carry over to another prisoner', async () => {
    const agent = request.agent(app)
    await agent.get('/prisoner/A1234BC?returnToService=prisonerProfile').expect(200)

    prisonerService.getPrisonerDetails.mockResolvedValue(prisoner({ prisonerNumber: 'B5678CD' }))
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ prisonerNumber: 'B5678CD' })])

    return agent
      .get('/prisoner/B5678CD')
      .expect(200)
      .expect(res => {
        expect(res.text).toMatch(listCrumb)
        expect(res.text).not.toMatch(profileCrumb)
      })
  })

  it('ignores any other returnToService value', async () => {
    return request(app)
      .get('/prisoner/A1234BC?returnToService=somewhereElse')
      .expect(200)
      .expect(res => expect(res.text).not.toMatch(profileCrumb))
  })

  it('does not offer the profile to someone here only for property held at this prison', async () => {
    // Held at Leeds with property left here: the profile would refuse this user, so the banner has no link either.
    prisonerService.getPrisonerDetails.mockResolvedValue(prisoner({ prisonId: 'LEI', prisonName: 'Leeds (HMP)' }))
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ id: 'here', prisonId: 'MDI', prisonerCurrentPrisonId: 'LEI' }),
    ])

    return request(app)
      .get('/prisoner/A1234BC?returnToService=prisonerProfile')
      .expect(200)
      .expect(res => {
        expect(res.text).toMatch(listCrumb)
        expect(res.text).not.toMatch(profileCrumb)
      })
  })
})

describe('GET /prisoner/:prisonerNumber/container/:id', () => {
  it("renders the container's history timeline and audits the view", async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ id: 'c1', currentSealNumber: 'SN0001' }),
    ])
    prisonerPropertyService.getContainerEvents.mockResolvedValue([
      event({ id: 'e2', eventType: 'MOVED', toStorageLocationType: 'BRANSTON' }),
      event({ id: 'e1', eventType: 'CREATED_SEALED', sealNumber: 'SN0001' }),
    ])

    return request(app)
      .get('/prisoner/A1234BC/container/c1')
      .expect('Content-Type', /html/)
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Property container history')
        expect(res.text).toContain('SN0001')
        expect(res.text).toContain('Added to storage')
        expect(res.text).toContain('Moved to Branston (offsite)')
        expect(prisonerPropertyService.getContainerEvents).toHaveBeenCalledWith('c1', user.username)
      })
  })

  it('resolves the acting user to their name, and shows "System generated" for system events', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ id: 'c1' })])
    prisonerPropertyService.getContainerEvents.mockResolvedValue([
      event({ id: 'e2', eventType: 'PRISONER_RELEASED', eventUserId: 'PRISONER_PROPERTY_API' }),
      event({ id: 'e1', eventType: 'CREATED_SEALED', eventUserId: 'AUSER' }),
    ])
    userService.getUserDisplayNames.mockResolvedValue(new Map([['AUSER', 'John Doe']]))

    return request(app)
      .get('/prisoner/A1234BC/container/c1')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('by John Doe')
        expect(res.text).toContain('System generated')
        expect(res.text).not.toContain('by AUSER')
        expect(res.text).not.toContain('by PRISONER_PROPERTY_API')
        expect(userService.getUserDisplayNames).toHaveBeenCalledWith(['PRISONER_PROPERTY_API', 'AUSER'], user.username)
      })
  })

  it('words a legacy record the clean-up archived, and credits the clean-up', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ id: 'c1', currentSealNumber: 'SN0001', currentStatus: 'REMOVED', removalOutcome: 'REMOVED' }),
    ])
    prisonerPropertyService.getContainerEvents.mockResolvedValue([
      event({ id: 'e2', eventType: 'REMOVED', eventUserId: 'LEGACY_CLEANUP', legacyCleanup: true }),
      event({ id: 'e1', eventType: 'CREATED_SEALED', sealNumber: 'SN0001' }),
    ])

    return request(app)
      .get('/prisoner/A1234BC/container/c1')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Seal SN0001 - Legacy property record archived following DPS migration')
        expect(res.text).toContain(
          'This record was automatically archived because it exceeded the applicable retention period before migration to DPS and no further property action was required.',
        )
        expect(res.text).toContain('Legacy property clean-up')
        expect(res.text).not.toContain('Removed from the establishment')
      })
  })

  it('falls back to the raw username when the name cannot be resolved', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ id: 'c1' })])
    prisonerPropertyService.getContainerEvents.mockResolvedValue([event({ id: 'e1', eventUserId: 'AUSER' })])
    userService.getUserDisplayNames.mockResolvedValue(new Map())

    return request(app)
      .get('/prisoner/A1234BC/container/c1')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('by AUSER')
      })
  })

  it('returns 404 when the container is not one of the prisoners and does not fetch events', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ id: 'c1' })])

    return request(app)
      .get('/prisoner/A1234BC/container/does-not-exist')
      .expect(404)
      .expect(() => {
        expect(prisonerPropertyService.getContainerEvents).not.toHaveBeenCalled()
      })
  })

  it('shows the no-caseload page and does not call the property API when there is no active caseload', async () => {
    userService.getActiveCaseload.mockResolvedValue({
      activeCaseloadId: null,
      activeCaseloadName: null,
      caseloadIds: [],
    })

    return request(app)
      .get('/prisoner/A1234BC/container/c1')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('You do not have an active caseload')
        expect(prisonerPropertyService.getPropertyForPrisoner).not.toHaveBeenCalled()
        expect(prisonerPropertyService.getContainerEvents).not.toHaveBeenCalled()
      })
  })

  it('returns 404 for an invalid prisoner number', async () => {
    withActiveCaseload()

    return request(app)
      .get('/prisoner/not-a-number/container/c1')
      .expect(404)
      .expect(() => {
        expect(prisonerPropertyService.getPropertyForPrisoner).not.toHaveBeenCalled()
      })
  })
})

const box = (overrides: Partial<BoxLocation>): BoxLocation => ({
  id: 'box1',
  prisonId: 'MDI',
  code: 'PROP1',
  localName: 'Reception Store',
  pathHierarchy: 'RECP-PROP1',
  name: 'Reception Store',
  containerCount: 0,
  capacity: 10,
  availableSpaces: 10,
  ...overrides,
})

const boxPage = (locations: BoxLocation[]): RestPage<BoxLocation> => ({
  content: locations,
  totalElements: locations.length,
  totalPages: locations.length === 0 ? 0 : 1,
  number: 0,
  size: 20,
  numberOfElements: locations.length,
  first: true,
  last: true,
})

const manageUser = { ...user, userRoles: ['PRISONERPROP__MANAGE'] }
const manageApp = () =>
  appWithAllRoutes({
    services: { auditService, prisonerPropertyService, prisonerService, userService, activeAgenciesService },
    userSupplier: () => manageUser,
  })

const locationAdminManageUser = { ...user, userRoles: ['PRISONERPROP__MANAGE', 'PRISONERPROP__LOCATION_ADMIN'] }
const locationAdminManageApp = () =>
  appWithAllRoutes({
    services: { auditService, prisonerPropertyService, prisonerService, userService, activeAgenciesService },
    userSupplier: () => locationAdminManageUser,
  })

describe('Prisoner access rules (MAPB-942)', () => {
  const releasedViewingApp = () =>
    appWithAllRoutes({
      services: { auditService, prisonerPropertyService, prisonerService, userService, activeAgenciesService },
      userSupplier: () => ({ ...user, userRoles: ['INACTIVE_BOOKINGS'] }),
    })

  // A prisoner now held at Leeds, with property at Leeds and some left behind here at Moorland.
  const atLeedsWithPropertyHere = () => {
    prisonerService.getPrisonerDetails.mockResolvedValue(
      prisoner({ prisonId: 'LEI', prisonName: 'Leeds (HMP)', cellLocation: 'L-1-001' }),
    )
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ id: 'here', prisonId: 'MDI', currentSealNumber: 'SNHERE', prisonerCurrentPrisonId: 'LEI' }),
      container({
        id: 'leeds',
        prisonId: 'LEI',
        prisonName: 'Leeds (HMP)',
        currentSealNumber: 'SNLEEDS',
        prisonerCurrentPrisonId: 'LEI',
      }),
    ])
  }

  // A prisoner held at Leeds with no property here: someone the user has no reason to see.
  const unrelatedPrisoner = () => {
    prisonerService.getPrisonerDetails.mockResolvedValue(prisoner({ prisonId: 'LEI', prisonName: 'Leeds (HMP)' }))
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ id: 'leeds', prisonId: 'LEI', prisonerCurrentPrisonId: 'LEI' }),
    ])
  }

  describe('a prisoner with no link to the user prison', () => {
    it.each([
      '/prisoner/A1234BC',
      '/prisoner/A1234BC/history',
      '/prisoner/A1234BC/returned',
      '/prisoner/A1234BC/container/leeds',
    ])('refuses %s as not found', async path => {
      withActiveCaseload()
      unrelatedPrisoner()

      return request(app)
        .get(path)
        .expect(404)
        .expect(res => {
          expect(res.text).not.toContain('Smith')
          expect(prisonerPropertyService.getPrisonerPropertyHistory).not.toHaveBeenCalled()
          expect(prisonerPropertyService.getContainerEvents).not.toHaveBeenCalled()
        })
    })

    it('does not return their photo', async () => {
      withActiveCaseload()
      unrelatedPrisoner()

      return request(app)
        .get('/prisoner/A1234BC/image')
        .expect(404)
        .expect(() => expect(prisonerService.getPrisonerImage).not.toHaveBeenCalled())
    })

    it('refuses a released prisoner without the released prisoner viewing role', async () => {
      withActiveCaseload()
      prisonerService.getPrisonerDetails.mockResolvedValue(prisoner({ prisonId: 'OUT', prisonName: null }))
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([])

      return request(app).get('/prisoner/A1234BC').expect(404)
    })

    it('refuses when the current prison cannot be found and there is no property here', async () => {
      withActiveCaseload()
      prisonerService.getPrisonerDetails.mockRejectedValue(new Error('prisoner-search down'))
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([])

      return request(app).get('/prisoner/A1234BC').expect(404)
    })

    it('refuses to start adding property for them', async () => {
      withActiveCaseload()
      unrelatedPrisoner()

      return request(manageApp())
        .get('/prisoner/A1234BC/add-container')
        .expect(404)
        .expect(() => expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled())
    })
  })

  describe('full access', () => {
    beforeEach(() => prisonerPropertyService.getContainerEvents.mockResolvedValue([]))

    it('is given when the prisoner is in any of the user caseloads, not only the active one', async () => {
      userService.getActiveCaseload.mockResolvedValue({
        activeCaseloadId: 'MDI',
        activeCaseloadName: 'Moorland (HMP & YOI)',
        caseloadIds: ['MDI', 'LEI'],
      })
      atLeedsWithPropertyHere()
      prisonerPropertyService.getPrisonerPropertyHistory.mockResolvedValue([
        timelineItem({ eventId: 'e-leeds', containerId: 'leeds', sealNumber: 'SNLEEDS' }),
        timelineItem({
          eventId: 'move',
          itemType: 'PRISONER_MOVEMENT',
          movementKind: 'TRANSFER_IN',
          containerId: null,
          eventType: null,
          toPrisonName: 'Leeds (HMP)',
        }),
      ])

      await request(app).get('/prisoner/A1234BC/container/leeds').expect(200)
      return request(app)
        .get('/prisoner/A1234BC/history')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('SNLEEDS')
          expect(res.text).toContain('Transferred in to')
          expect(res.text).toMatch(/<a [^>]*data-qa="banner-name"/)
        })
    })

    it.each(['OUT', 'TRN'])(
      'is given for a prisoner at %s to a user with the released prisoner viewing role',
      async id => {
        withActiveCaseload()
        prisonerService.getPrisonerDetails.mockResolvedValue(prisoner({ prisonId: id, prisonName: null }))
        prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
          container({ id: 'leeds', prisonId: 'LEI', prisonerCurrentPrisonId: id }),
        ])
        prisonerService.getPrisonerImage.mockResolvedValue(Readable.from(['image-bytes']))

        await request(releasedViewingApp()).get('/prisoner/A1234BC/container/leeds').expect(200)
        return request(releasedViewingApp()).get('/prisoner/A1234BC/image').expect(200)
      },
    )

    it('falls back to the prison on the property records when prisoner search fails', async () => {
      withActiveCaseload()
      prisonerService.getPrisonerDetails.mockRejectedValue(new Error('prisoner-search down'))
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
        container({ id: 'leeds', prisonId: 'LEI', prisonerCurrentPrisonId: 'MDI' }),
      ])

      return request(app).get('/prisoner/A1234BC/container/leeds').expect(200)
    })
  })

  describe('access only because property is held here', () => {
    it('allows the receiving prison to view an incoming container without exposing unrelated containers', async () => {
      withActiveCaseload()
      prisonerService.getPrisonerDetails.mockResolvedValue(prisoner({ prisonId: 'LEI', prisonName: 'Leeds (HMP)' }))
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
        container({
          id: 'incoming',
          prisonId: 'LEI',
          prisonerCurrentPrisonId: 'LEI',
          removalOutcome: 'TRANSFERRED',
          receivingPrisonId: 'MDI',
        }),
        container({ id: 'other', prisonId: 'LEI', prisonerCurrentPrisonId: 'LEI', receivingPrisonId: 'IWI' }),
      ])
      prisonerPropertyService.getContainerEvents.mockResolvedValue([])

      await request(app).get('/prisoner/A1234BC/container/incoming').expect(200)
      await request(app).get('/prisoner/A1234BC/container/other').expect(404)
    })

    it('shows only the property held at this prison, with no link to the prisoner profile', async () => {
      withActiveCaseload()
      atLeedsWithPropertyHere()

      return request(app)
        .get('/prisoner/A1234BC')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('SNHERE')
          expect(res.text).not.toContain('SNLEEDS')
          expect(res.text).not.toContain('L-1-001')
          expect(res.text).not.toMatch(/<a [^>]*data-qa="banner-name"/)
          expect(res.text).toContain('data-qa="banner-name"')
        })
    })

    it('counts property no longer held here, so links from the establishment list still work', async () => {
      withActiveCaseload()
      prisonerService.getPrisonerDetails.mockResolvedValue(prisoner({ prisonId: 'OUT', prisonName: null }))
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
        container({
          id: 'returned',
          prisonId: 'MDI',
          removalOutcome: 'RETURNED',
          removalDate: '2026-09-01',
          currentStatus: 'RETURNED',
          currentSealNumber: 'SNRETURNED',
          prisonerCurrentPrisonId: 'OUT',
        }),
        container({ id: 'leeds', prisonId: 'LEI', removalOutcome: 'RETURNED', currentSealNumber: 'SNLEEDS' }),
      ])

      return request(app)
        .get('/prisoner/A1234BC/returned')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('SNRETURNED')
          expect(res.text).not.toContain('SNLEEDS')
        })
    })

    it('limits the history to this prison property and leaves out the prisoner movements', async () => {
      withActiveCaseload()
      atLeedsWithPropertyHere()
      prisonerPropertyService.getPrisonerPropertyHistory.mockResolvedValue([
        timelineItem({ eventId: 'e-here', containerId: 'here', sealNumber: 'SNHERE', containerSealNumber: 'SNHERE' }),
        timelineItem({
          eventId: 'e-leeds',
          containerId: 'leeds',
          sealNumber: 'SNLEEDS',
          containerSealNumber: 'SNLEEDS',
        }),
        timelineItem({
          eventId: 'move',
          itemType: 'PRISONER_MOVEMENT',
          movementKind: 'TRANSFER_IN',
          containerId: null,
          eventType: null,
          toPrisonName: 'Leeds (HMP)',
        }),
      ])

      return request(app)
        .get('/prisoner/A1234BC/history')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('SNHERE')
          expect(res.text).not.toContain('SNLEEDS')
          expect(res.text).not.toContain('Transferred in to')
        })
    })

    it('refuses the history of a container held at another prison', async () => {
      withActiveCaseload()
      atLeedsWithPropertyHere()

      return request(app)
        .get('/prisoner/A1234BC/container/leeds')
        .expect(404)
        .expect(() => expect(prisonerPropertyService.getContainerEvents).not.toHaveBeenCalled())
    })

    it('returns the photo', async () => {
      withActiveCaseload()
      atLeedsWithPropertyHere()
      prisonerService.getPrisonerImage.mockResolvedValue(Readable.from(['image-bytes']))

      return request(app).get('/prisoner/A1234BC/image').expect(200)
    })

    it('allows adding property here for them', async () => {
      withActiveCaseload()
      atLeedsWithPropertyHere()

      return request(manageApp())
        .get('/prisoner/A1234BC/add-container')
        .expect(302)
        .expect('Location', '/prisoner/A1234BC/add-container/details')
    })
  })
})

describe('Add container journey - access control', () => {
  it('renders the Add property button on the person view for a user with the manage role', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])

    return request(manageApp())
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Add a property container')
        expect(res.text).toContain('/prisoner/A1234BC/add-container')
      })
  })

  it('hides the Add property button from a user without the manage role', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])

    return request(app)
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).not.toContain('/prisoner/A1234BC/add-container')
      })
  })

  it('forbids the journey for a user without the manage role', async () => {
    withActiveCaseload()

    return request(app)
      .get('/prisoner/A1234BC/add-container/details')
      .expect(403)
      .expect(() => {
        expect(userService.getActiveCaseload).not.toHaveBeenCalled()
      })
  })
})

describe('Active-prison write gate', () => {
  it('hides the Add button and shows the NOMIS banner on the list when the prison is not active in DPS', async () => {
    withActiveCaseload()
    activeAgenciesService.isPrisonActive.mockResolvedValue(false)
    prisonerPropertyService.getPrisonProperty.mockResolvedValue(emptyPage)

    return request(manageApp())
      .get('/')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('currently managed in NOMIS')
        expect(res.text).not.toContain('Add a property container')
      })
  })

  it('hides the Add property button and shows the NOMIS banner on the person view when the prison is not active', async () => {
    withActiveCaseload()
    activeAgenciesService.isPrisonActive.mockResolvedValue(false)
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])

    return request(manageApp())
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('currently managed in NOMIS')
        expect(res.text).not.toContain('/prisoner/A1234BC/add-container')
      })
  })

  // The Add property button is rendered by the header partial shared by all three person tabs, so each
  // has to gate on the active prison. The history and returned tabs once gated on the role alone, which
  // put a button on the page that the write journey then rejected with the autherror page (MAPB-738).
  it.each([
    ['history', '/prisoner/A1234BC/history'],
    ['returned', '/prisoner/A1234BC/returned'],
  ])(
    'hides the Add property button and shows the NOMIS banner on the %s tab when the prison is not active',
    async (_tab, url) => {
      withActiveCaseload()
      activeAgenciesService.isPrisonActive.mockResolvedValue(false)
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
      prisonerPropertyService.getPrisonerPropertyHistory.mockResolvedValue([])

      return request(manageApp())
        .get(url)
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('currently managed in NOMIS')
          expect(res.text).not.toContain('/prisoner/A1234BC/add-container')
        })
    },
  )

  it.each([
    ['property', '/prisoner/A1234BC'],
    ['history', '/prisoner/A1234BC/history'],
    ['returned', '/prisoner/A1234BC/returned'],
  ])('shows the Add property button and no banner on the %s tab when the prison is active', async (_tab, url) => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.getPrisonerPropertyHistory.mockResolvedValue([])

    return request(manageApp())
      .get(url)
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('/prisoner/A1234BC/add-container')
        expect(res.text).not.toContain('currently managed in NOMIS')
      })
  })

  it.each([
    ['property', '/prisoner/A1234BC'],
    ['history', '/prisoner/A1234BC/history'],
    ['returned', '/prisoner/A1234BC/returned'],
  ])('shows neither the button nor the banner on the %s tab without the manage role', async (_tab, url) => {
    withActiveCaseload()
    activeAgenciesService.isPrisonActive.mockResolvedValue(false)
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.getPrisonerPropertyHistory.mockResolvedValue([])

    return request(app)
      .get(url)
      .expect(200)
      .expect(res => {
        expect(res.text).not.toContain('/prisoner/A1234BC/add-container')
        expect(res.text).not.toContain('currently managed in NOMIS')
      })
  })

  it('forbids a GET write journey when the prison is not active, even with the manage role', async () => {
    withActiveCaseload()
    activeAgenciesService.isPrisonActive.mockResolvedValue(false)

    return request(manageApp()).get('/prisoner/A1234BC/add-container/details').expect(403)
  })

  it('forbids a POST write journey when the prison is not active, even with the manage role', async () => {
    withActiveCaseload()
    activeAgenciesService.isPrisonActive.mockResolvedValue(false)

    return request(manageApp())
      .post('/prisoner/A1234BC/add-container/confirm')
      .type('form')
      .send({})
      .expect(403)
      .expect(() => {
        expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()
      })
  })

  it('does not show the NOMIS banner to a user without the manage role', async () => {
    withActiveCaseload()
    activeAgenciesService.isPrisonActive.mockResolvedValue(false)
    prisonerPropertyService.getPrisonProperty.mockResolvedValue(emptyPage)

    return request(app)
      .get('/')
      .expect(200)
      .expect(res => {
        expect(res.text).not.toContain('currently managed in NOMIS')
      })
  })
})

describe('Add container journey - search entry', () => {
  it('renders the search page from the establishment list', async () => {
    withActiveCaseload()

    return request(manageApp())
      .get('/add-container')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Who is the property container for?')
        expect(res.text).toContain('Search by name or prison number.')
      })
  })

  it('errors on an empty search term', async () => {
    withActiveCaseload()

    return request(manageApp())
      .get('/add-container?q=')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('There is a problem')
        expect(res.text).toContain('Enter a name or prison number')
      })
  })

  it('lists matching prisoners scoped to the caseload with add and view actions', async () => {
    withActiveCaseload()
    prisonerService.searchPrisoners.mockResolvedValue({
      ...emptyPage,
      totalElements: 1,
      totalPages: 1,
      numberOfElements: 1,
      content: [
        prisoner({ prisonerNumber: 'A0038EA', firstName: 'Matthew', lastName: 'Sonom', cellLocation: 'F-7-003' }),
      ],
    } as never)

    await request(manageApp())
      .get('/add-container?q=Sonom')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('A0038EA')
        expect(res.text).toContain('F-7-003')
        expect(res.text).toContain('/prisoner/A0038EA/add-container?from=list')
        expect(res.text).toContain('/prisoner/A0038EA/image')
        // photo sits in its own leading column, sized to the standard 90px width
        expect(res.text).toContain('class="app-prisoner-photo"')
        expect(res.text).toContain('width="90"')
      })

    expect(prisonerService.searchPrisoners).toHaveBeenCalledWith('Sonom', 'MDI', 0, 50, user.username)
  })

  it('forbids the search page for a user without the manage role', async () => {
    withActiveCaseload()

    return request(app).get('/add-container').expect(403)
  })
})

describe('Add container journey - steps', () => {
  const startJourney = async (agent: ReturnType<typeof request.agent>, from = 'person') => {
    await agent.get(`/prisoner/A1234BC/add-container?from=${from}`).expect(302)
  }

  describe('in-place receipt enabled', () => {
    const originalFlag = config.receiveContainersEnabled
    const incoming = container({
      id: 'incoming',
      prisonId: 'LEI',
      prisonName: 'Leeds (HMP)',
      currentSealNumber: 'OLD123',
      currentStatus: 'TRANSFER',
      receivingPrisonId: 'MDI',
      containerType: 'VALUABLES',
      proposedDisposalDate: '2099-01-01',
    })
    const notFound = { responseStatus: 404, data: { errorCode: 'INCOMING_CONTAINER_NOT_FOUND' } }
    const enterDetails = (agent: ReturnType<typeof request.agent>, seal = 'OLD123', previousSeal?: string) =>
      agent.post('/prisoner/A1234BC/add-container/details').type('form').send({
        'containers[0][sealNumber]': seal,
        'containers[0][previousSealNumber]': previousSeal,
        'containers[0][containerType]': 'STANDARD',
      })
    const selectLocation = (agent: ReturnType<typeof request.agent>) =>
      agent
        .post('/prisoner/A1234BC/add-container/location/0')
        .type('form')
        .send({ internalLocationId: 'box1', locationName: 'Reception Store' })
        .expect(302)
    const confirm = (agent: ReturnType<typeof request.agent>) =>
      agent.post('/prisoner/A1234BC/add-container/confirm').type('form').send({})

    beforeEach(() => {
      config.receiveContainersEnabled = true
      withActiveCaseload()
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({}), incoming])
      prisonerPropertyService.findIncomingContainer.mockResolvedValue([incoming])
      prisonerPropertyService.receiveContainer.mockResolvedValue(container({ id: 'incoming' }))
      prisonerPropertyService.createContainer.mockResolvedValue(container({ id: 'new' }))
    })

    afterEach(() => {
      config.receiveContainersEnabled = originalFlag
    })

    it.each([null, 'TRANSFERRED'] as const)(
      'receives the existing container and retains type and disposal date (%s)',
      async removalOutcome => {
        prisonerPropertyService.findIncomingContainer.mockResolvedValue([
          {
            ...incoming,
            removalOutcome,
            prisonName: null,
          },
        ])
        const agent = request.agent(manageApp())
        await startJourney(agent)
        await enterDetails(agent).expect(302)
        await selectLocation(agent)
        await agent
          .get('/prisoner/A1234BC/add-container/check')
          .expect(200)
          .expect(res => {
            expect(res.text).toContain('Matched to property due in from Leeds (HMP)')
            expect(res.text).toContain('Valuables')
            expect(res.text).toContain('1 January 2099')
            expect(res.text).toContain(
              'The property type and disposal date shown are from the existing container record and will be retained. Any values you entered for these have not been used.',
            )
            expect(res.text).not.toContain('Previous seal number')
            expect(res.text).not.toContain('data-qa="receipt-warning-0"')
          })
        await confirm(agent).expect(302)
        expect(prisonerPropertyService.receiveContainer).toHaveBeenCalledWith(
          'incoming',
          {
            prisonerNumber: 'A1234BC',
            receivingPrisonId: 'MDI',
            sealNumber: 'OLD123',
            internalLocationId: 'box1',
            locationType: undefined,
          },
          user.username,
        )
        expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()
        expect(prisonerPropertyService.updateContainer).not.toHaveBeenCalled()
      },
    )

    it.each([null, 'IWI'])('warns when a current-seal match is stored (%s)', async receivingPrisonId => {
      const matched: PrisonerPropertyContainer = {
        ...incoming,
        currentStatus: 'STORED',
        removalOutcome: null,
        receivingPrisonId,
        prisonerCurrentPrisonId: null,
      }
      prisonerPropertyService.findIncomingContainer.mockResolvedValue([matched])
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({}), matched])
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent).expect(302)
      await selectLocation(agent)
      await agent
        .get('/prisoner/A1234BC/add-container/check')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('recorded as Stored')
          expect(res.text).toContain(
            'Only continue if you have physically verified that the seal matches the container received.',
          )
          expect(res.text).not.toContain(
            'Only continue if you have confirmed that this is the same property container.',
          )
          expect(res.text).toContain('Stored.<br/><br/>Only continue')
          expect(res.text).toContain('container received.<br/><br/>Continuing will transfer')
          expect(res.text).toContain('transfer the container from Leeds (HMP) to Moorland (HMP &amp; YOI)')
          expect(res.text).not.toContain('type="checkbox"')
        })

      await confirm(agent).expect(302).expect('location', '/prisoner/A1234BC')
      expect(prisonerPropertyService.receiveContainer).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['STORED', undefined, 'MDI'],
      ['STORED', 'OLD123', 'MDI'],
      ['STORED', undefined, null],
      ['STORED', 'OLD123', 'IWI'],
      ['DUE_FOR_TRANSFER_OUT', undefined, 'MDI'],
      ['DUE_FOR_TRANSFER_OUT', 'OLD123', 'MDI'],
      ['DUE_FOR_RETURN', undefined, 'MDI'],
      ['DUE_FOR_RETURN', 'OLD123', 'MDI'],
      ['DISPOSAL_REQUIRED', undefined, 'MDI'],
      ['DISPOSAL_REQUIRED', 'OLD123', 'MDI'],
      ['REVIEW_REQUIRED', undefined, 'MDI'],
      ['REVIEW_REQUIRED', 'OLD123', 'MDI'],
    ] as const)(
      'warns for non-transferred property held elsewhere (%s, previous seal %s, receiving prison %s)',
      async (currentStatus, previousSeal, receivingPrisonId) => {
        const matched: PrisonerPropertyContainer = {
          ...incoming,
          currentStatus,
          removalOutcome: null,
          receivingPrisonId,
        }
        prisonerPropertyService.findIncomingContainer.mockResolvedValue([matched])
        prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({}), matched])
        const agent = request.agent(manageApp())
        await startJourney(agent)
        await enterDetails(agent, previousSeal ? 'NEW123' : 'OLD123', previousSeal).expect(302)
        await selectLocation(agent)
        await agent
          .get('/prisoner/A1234BC/add-container/check')
          .expect(200)
          .expect(res => {
            expect(res.text).toContain('Matched to property at Leeds (HMP)')
            expect(res.text).toContain('data-qa="receipt-warning-0"')
            expect(res.text).toContain(
              previousSeal
                ? 'Only continue if you have confirmed that this is the same property container.'
                : 'Only continue if you have physically verified that the seal matches the container received.',
            )
            expect(res.text).not.toContain(
              previousSeal
                ? 'Only continue if you have physically verified that the seal matches the container received.'
                : 'Only continue if you have confirmed that this is the same property container.',
            )
          })
        await confirm(agent).expect(302).expect('location', '/prisoner/A1234BC')
        expect(prisonerPropertyService.receiveContainer).toHaveBeenCalledTimes(1)
      },
    )

    it('looks up an explicit previous seal and receives with the new seal', async () => {
      const matched: PrisonerPropertyContainer = {
        ...incoming,
        currentStatus: 'STORED',
        removalOutcome: null,
        receivingPrisonId: 'IWI',
        prisonerCurrentPrisonId: null,
      }
      prisonerPropertyService.findIncomingContainer.mockResolvedValue([matched])
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({}), matched])
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent, 'NEW123', 'OLD123').expect(302)
      await selectLocation(agent)
      await agent
        .get('/prisoner/A1234BC/add-container/check')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Previous seal number')
          expect(res.text).toContain('Matched to property at Leeds (HMP)')
          expect(res.text).toContain('Only continue if you have confirmed that this is the same property container.')
          expect(res.text).not.toContain('physically verified that the seal matches')
          expect(res.text).toContain('Stored.<br/><br/>Only continue')
          expect(res.text).toContain('same property container.<br/><br/>Continuing will transfer')
          expect(res.text).not.toContain('type="checkbox"')
        })
      await confirm(agent).expect(302).expect('location', '/prisoner/A1234BC')
      expect(prisonerPropertyService.findIncomingContainer).toHaveBeenCalledWith(
        'A1234BC',
        'MDI',
        'OLD123',
        user.username,
      )
      expect(prisonerPropertyService.receiveContainer).toHaveBeenCalledWith(
        'incoming',
        expect.objectContaining({ sealNumber: 'NEW123' }),
        user.username,
      )
      expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()
    })

    it.each([
      ['MDI', undefined],
      ['MDI', 'OLD123'],
      ['IWI', undefined],
      ['IWI', 'OLD123'],
    ])('does not warn for transferred-out property (%s, previous seal %s)', async (receivingPrisonId, previousSeal) => {
      const matched: PrisonerPropertyContainer = {
        ...incoming,
        removalOutcome: 'TRANSFERRED',
        receivingPrisonId,
        prisonerCurrentPrisonId: 'MDI',
      }
      prisonerPropertyService.findIncomingContainer.mockResolvedValue([matched])
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({}), matched])
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent, previousSeal ? 'NEW123' : 'OLD123', previousSeal).expect(302)
      await selectLocation(agent)
      await agent
        .get('/prisoner/A1234BC/add-container/check')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Matched to property due in from Leeds (HMP)')
          expect(res.text).not.toContain('data-qa="receipt-warning-0"')
        })
    })

    it('does not warn for transferred-out property missing from the property list at check answers', async () => {
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent).expect(302)
      await selectLocation(agent)
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
      await agent
        .get('/prisoner/A1234BC/add-container/check')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Matched to property due in from Leeds (HMP)')
          expect(res.text).not.toContain('data-qa="receipt-warning-0"')
        })
    })

    it('warns for stored property while the person is in transit', async () => {
      const matched: PrisonerPropertyContainer = {
        ...incoming,
        currentStatus: 'STORED',
        removalOutcome: null,
        prisonerCurrentPrisonId: 'TRN',
      }
      prisonerPropertyService.findIncomingContainer.mockResolvedValue([matched])
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({}), matched])
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent).expect(302)
      await selectLocation(agent)
      await agent
        .get('/prisoner/A1234BC/add-container/check')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('data-qa="receipt-warning-0"')
          expect(res.text).toContain('recorded as Stored')
        })
    })

    it('accepts a source approved by the API even if its transfer destination differs', async () => {
      prisonerPropertyService.findIncomingContainer.mockResolvedValue([
        {
          ...incoming,
          removalOutcome: 'TRANSFERRED',
          receivingPrisonId: 'IWI',
        },
      ])
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent).expect(302)
      await selectLocation(agent)
      await confirm(agent).expect(302)
      expect(prisonerPropertyService.receiveContainer).toHaveBeenCalled()
      expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()
    })

    it('receives excess property at Branston using the existing source type', async () => {
      prisonerPropertyService.findIncomingContainer.mockResolvedValue([{ ...incoming, containerType: 'EXCESS' }])
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent).expect(302).expect('location', '/prisoner/A1234BC/add-container/where-stored/0')
      await agent
        .post('/prisoner/A1234BC/add-container/where-stored/0')
        .type('form')
        .send({ storageChoice: 'branston' })
        .expect(302)
      await confirm(agent).expect(302)
      expect(prisonerPropertyService.receiveContainer).toHaveBeenCalledWith(
        'incoming',
        {
          prisonerNumber: 'A1234BC',
          receivingPrisonId: 'MDI',
          sealNumber: 'OLD123',
          locationType: 'BRANSTON',
          internalLocationId: undefined,
        },
        user.username,
      )
      expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()
    })

    it('receives matched property and creates unmatched property in the same journey', async () => {
      prisonerPropertyService.findIncomingContainer.mockImplementation(async (_prisonerNumber, _prisonId, seal) => {
        if (seal === 'OLD123') return [incoming]
        throw notFound
      })
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await agent
        .post('/prisoner/A1234BC/add-container/details')
        .type('form')
        .send({
          'containers[0][sealNumber]': 'OLD123',
          'containers[0][containerType]': 'STANDARD',
          'containers[1][sealNumber]': 'NEW',
          'containers[1][containerType]': 'STANDARD',
        })
        .expect(302)
      await selectLocation(agent)
      await agent
        .post('/prisoner/A1234BC/add-container/location/1')
        .type('form')
        .send({ internalLocationId: 'box2', locationName: 'Another store' })
        .expect(302)
      await agent
        .get('/prisoner/A1234BC/add-container/check')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('data-qa="retained-details-0"')
          expect(res.text).not.toContain('data-qa="retained-details-1"')
        })
      await confirm(agent).expect(302)
      expect(prisonerPropertyService.receiveContainer).toHaveBeenCalledTimes(1)
      expect(prisonerPropertyService.createContainer).toHaveBeenCalledTimes(1)
      expect(prisonerPropertyService.createContainer).toHaveBeenCalledWith(
        expect.objectContaining({ sealNumber: 'NEW', internalLocationId: 'box2', previousSealNumber: undefined }),
        user.username,
      )
    })

    it('retries only containers that were not written before a later failure', async () => {
      prisonerPropertyService.findIncomingContainer.mockImplementation(async (_prisonerNumber, _prisonId, seal) => {
        if (seal === 'OLD123') return [incoming]
        throw notFound
      })
      prisonerPropertyService.createContainer.mockRejectedValueOnce({ responseStatus: 409 })
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await agent
        .post('/prisoner/A1234BC/add-container/details')
        .type('form')
        .send({
          'containers[0][sealNumber]': 'OLD123',
          'containers[0][containerType]': 'STANDARD',
          'containers[1][sealNumber]': 'NEW',
          'containers[1][containerType]': 'STANDARD',
        })
        .expect(302)
      await selectLocation(agent)
      await agent
        .post('/prisoner/A1234BC/add-container/location/1')
        .type('form')
        .send({ internalLocationId: 'box2', locationName: 'Another store' })
        .expect(302)

      await confirm(agent).expect(302).expect('location', '/prisoner/A1234BC/add-container/details')
      expect(prisonerPropertyService.receiveContainer).toHaveBeenCalledTimes(1)
      expect(flashProvider).toHaveBeenCalledWith(
        'error',
        'A property container with this seal number already exists. Enter a different seal number. 1 property container was added before this error. The remaining containers are saved for retry.',
      )

      await enterDetails(agent, 'NEW').expect(302)
      await confirm(agent).expect(302)
      expect(prisonerPropertyService.receiveContainer).toHaveBeenCalledTimes(1)
      expect(prisonerPropertyService.createContainer).toHaveBeenCalledTimes(2)
      expect(prisonerPropertyService.createContainer).toHaveBeenLastCalledWith(
        expect.objectContaining({ sealNumber: 'NEW', internalLocationId: 'box2' }),
        user.username,
      )
    })

    it('creates new property only for a recognised current-seal lookup miss', async () => {
      prisonerPropertyService.findIncomingContainer.mockRejectedValue(notFound)
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent, 'NEW').expect(302)
      await selectLocation(agent)
      await confirm(agent).expect(302)
      expect(prisonerPropertyService.createContainer).toHaveBeenCalledWith(
        expect.objectContaining({
          sealNumber: 'NEW',
          containerType: 'STANDARD',
          previousSealNumber: undefined,
        }),
        user.username,
      )
      expect(prisonerPropertyService.receiveContainer).not.toHaveBeenCalled()
    })

    it.each([
      [400, 'A storage location could not be used. Check the containers and try again.'],
      [409, 'A property container with this seal number already exists. Enter a different seal number.'],
    ])('shows the create error for new property when receipt is enabled (%s)', async (responseStatus, message) => {
      prisonerPropertyService.findIncomingContainer.mockRejectedValue(notFound)
      prisonerPropertyService.createContainer.mockRejectedValue({ responseStatus })
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent, 'NEW').expect(302)
      await selectLocation(agent)
      await confirm(agent).expect(302).expect('location', '/prisoner/A1234BC/add-container/details')
      expect(flashProvider).toHaveBeenCalledWith('error', message)
      expect(prisonerPropertyService.receiveContainer).not.toHaveBeenCalled()
    })

    it('propagates a create 404 instead of showing an incoming-container error', async () => {
      prisonerPropertyService.findIncomingContainer.mockRejectedValue(notFound)
      prisonerPropertyService.createContainer.mockRejectedValue({ responseStatus: 404 })
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent, 'NEW').expect(302)
      await selectLocation(agent)
      await confirm(agent).expect(500)
      expect(prisonerPropertyService.receiveContainer).not.toHaveBeenCalled()
    })

    it('shows the receipt error when receipt fails after creating a container', async () => {
      prisonerPropertyService.findIncomingContainer.mockImplementation(async (_prisonerNumber, _prisonId, seal) => {
        if (seal === 'OLD123') return [incoming]
        throw notFound
      })
      prisonerPropertyService.receiveContainer.mockRejectedValueOnce({ responseStatus: 404 })
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await agent
        .post('/prisoner/A1234BC/add-container/details')
        .type('form')
        .send({
          'containers[0][sealNumber]': 'NEW',
          'containers[0][containerType]': 'STANDARD',
          'containers[1][sealNumber]': 'OLD123',
          'containers[1][containerType]': 'STANDARD',
        })
        .expect(302)
      await selectLocation(agent)
      await agent
        .post('/prisoner/A1234BC/add-container/location/1')
        .type('form')
        .send({ internalLocationId: 'box2', locationName: 'Another store' })
        .expect(302)
      await confirm(agent).expect(302).expect('location', '/prisoner/A1234BC/add-container/details')
      expect(flashProvider).toHaveBeenCalledWith(
        'error',
        "The incoming property container could not be found. Check this person's property and try again. 1 property container was added before this error. The remaining containers are saved for retry.",
      )
      expect(prisonerPropertyService.createContainer).toHaveBeenCalledTimes(1)
      expect(prisonerPropertyService.receiveContainer).toHaveBeenCalledTimes(1)
    })

    it('retains the remaining selection after a partially completed batch', async () => {
      prisonerPropertyService.findIncomingContainer.mockImplementation(async (_prisonerNumber, _prisonId, seal) => {
        if (seal === 'OLD123') return [incoming, { ...incoming, id: 'incoming-2' }]
        throw notFound
      })
      prisonerPropertyService.receiveContainer.mockRejectedValueOnce({ responseStatus: 404 })
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await agent
        .post('/prisoner/A1234BC/add-container/details')
        .type('form')
        .send({
          'containers[0][sealNumber]': 'NEW',
          'containers[0][containerType]': 'STANDARD',
          'containers[1][sealNumber]': 'OLD123',
          'containers[1][containerType]': 'STANDARD',
          'containers[1][incomingContainerId]': 'incoming-2',
        })
        .expect(302)
      await selectLocation(agent)
      await agent
        .post('/prisoner/A1234BC/add-container/location/1')
        .type('form')
        .send({ internalLocationId: 'box2', locationName: 'Another store' })
        .expect(302)
      await confirm(agent).expect(302).expect('location', '/prisoner/A1234BC/add-container/details')
      await agent
        .get('/prisoner/A1234BC/add-container/details')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('name="containers[0][incomingContainerId]"')
          expect(res.text).toMatch(/value="incoming-2"[^>]*checked/)
        })
    })

    it('clears the incoming ID when the current seal is changed to unmatched property', async () => {
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent).expect(302)
      await selectLocation(agent)
      await agent
        .get('/prisoner/A1234BC/add-container/details')
        .expect(200)
        .expect(res => {
          expect(res.text).not.toMatch(/name="containers\[0\]\[previousSealNumber\]"\s+value="OLD123"/)
        })
      prisonerPropertyService.findIncomingContainer.mockRejectedValue(notFound)
      await enterDetails(agent, 'NEW').expect(302)
      await selectLocation(agent)
      await confirm(agent).expect(302)
      expect(prisonerPropertyService.createContainer).toHaveBeenCalledWith(
        expect.objectContaining({ sealNumber: 'NEW' }),
        user.username,
      )
      expect(prisonerPropertyService.receiveContainer).not.toHaveBeenCalled()
    })

    it('rejects an unmatched explicit previous seal on its field', async () => {
      prisonerPropertyService.findIncomingContainer.mockRejectedValue(notFound)
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent, 'NEW', 'TYPO')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('There is no incoming property with seal number TYPO')
          expect(res.text).toContain('href="#containers-0-previousSealNumber"')
        })
      expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()
      expect(prisonerPropertyService.receiveContainer).not.toHaveBeenCalled()
    })

    it('lets staff choose among matching incoming containers', async () => {
      const other = { ...incoming, id: 'incoming-2', prisonName: 'Brixton (HMP)', containerType: 'STANDARD' as const }
      prisonerPropertyService.findIncomingContainer.mockResolvedValue([incoming, other])
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({}), incoming, other])
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent, 'NEW123', 'OLD123')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Select which incoming property container to receive')
          expect(res.text).toContain('href="#containers-0-incomingContainerId"')
          expect(res.text).toContain('Leeds (HMP)')
          expect(res.text).toContain('Brixton (HMP)')
        })
      await agent
        .post('/prisoner/A1234BC/add-container/details')
        .type('form')
        .send({
          'containers[0][sealNumber]': 'NEW123',
          'containers[0][previousSealNumber]': 'OLD123',
          'containers[0][containerType]': 'VALUABLES',
          'containers[0][incomingContainerId]': 'incoming-2',
        })
        .expect(302)
      await selectLocation(agent)
      await agent
        .get('/prisoner/A1234BC/add-container/check')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Matched to property due in from Brixton (HMP)')
          expect(res.text).toContain('Matched container reference')
          expect(res.text).toContain('incoming-2')
          expect(res.text).toContain('Standard')
        })
      await confirm(agent).expect(302)
      expect(prisonerPropertyService.receiveContainer).toHaveBeenCalledWith(
        'incoming-2',
        expect.objectContaining({ sealNumber: 'NEW123' }),
        user.username,
      )
      expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()
    })

    it.each([
      [null, ''],
      ['Moorland <b>Reception</b> & Co', ' to Moorland &lt;b&gt;Reception&lt;/b&gt; &amp; Co'],
    ])(
      'escapes warning names and handles a missing active prison name (%s)',
      async (activeCaseloadName, destination) => {
        userService.getActiveCaseload.mockResolvedValue({
          activeCaseloadId: 'MDI',
          activeCaseloadName,
          caseloadIds: ['MDI'],
        })
        prisonerPropertyService.findIncomingContainer.mockResolvedValue([
          { ...incoming, prisonName: 'Leeds <script>alert("x")</script> & Co', currentStatus: 'STORED' },
        ])
        const agent = request.agent(manageApp())
        await startJourney(agent)
        await enterDetails(agent).expect(302)
        await selectLocation(agent)
        await agent
          .get('/prisoner/A1234BC/add-container/check')
          .expect(200)
          .expect(res => {
            expect(res.text).toContain('Leeds &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; Co')
            expect(res.text).not.toContain('Leeds <script>')
            expect(res.text).toContain(
              `Continuing will transfer the container from Leeds &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; Co${destination}. If the seal`,
            )
            expect(res.text).not.toContain('to null.')
            expect(res.text).not.toContain('Moorland <b>')
          })
      },
    )

    it('keeps a selected match when adding another container, validating and returning from check answers', async () => {
      const other = { ...incoming, id: 'incoming-2' }
      prisonerPropertyService.findIncomingContainer.mockResolvedValue([incoming, other])
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent).expect(200)
      const selected = {
        'containers[0][sealNumber]': 'OLD123',
        'containers[0][containerType]': 'STANDARD',
        'containers[0][incomingContainerId]': 'incoming-2',
      }
      const expectSelected = (text: string) => {
        expect(text).toMatch(/value="incoming-2"[^>]*checked/)
        expect(text).toContain('reference incoming-2')
      }
      await agent
        .post('/prisoner/A1234BC/add-container/details')
        .type('form')
        .send({ ...selected, action: 'addAnother' })
        .expect(200)
        .expect(res => expectSelected(res.text))
      await agent
        .post('/prisoner/A1234BC/add-container/details')
        .type('form')
        .send({ ...selected, 'containers[1][sealNumber]': '' })
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Enter the property container')
          expectSelected(res.text)
        })
      await agent.post('/prisoner/A1234BC/add-container/details').type('form').send(selected).expect(302)
      await selectLocation(agent)
      await agent
        .get('/prisoner/A1234BC/add-container/check')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Matched container reference')
          expect(res.text).toContain('incoming-2')
        })
      await agent
        .get('/prisoner/A1234BC/add-container/details')
        .expect(200)
        .expect(res => expectSelected(res.text))
      await agent.post('/prisoner/A1234BC/add-container/details').type('form').send(selected).expect(302)
      await confirm(agent).expect(302)
      expect(prisonerPropertyService.receiveContainer).toHaveBeenCalledWith(
        'incoming-2',
        expect.anything(),
        user.username,
      )
    })

    it.each(['current', 'previous'])('clears a selection when the %s match seal changes', async path => {
      prisonerPropertyService.findIncomingContainer.mockResolvedValue([incoming, { ...incoming, id: 'incoming-2' }])
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(
        agent,
        path === 'previous' ? 'NEW123' : 'OLD123',
        path === 'previous' ? 'OLD123' : undefined,
      ).expect(200)
      prisonerPropertyService.findIncomingContainer.mockRejectedValue(notFound)
      await agent
        .post('/prisoner/A1234BC/add-container/details')
        .type('form')
        .send({
          'containers[0][sealNumber]': 'NEW456',
          'containers[0][previousSealNumber]': path === 'previous' ? 'MISSING' : '',
          'containers[0][containerType]': 'STANDARD',
          'containers[0][incomingContainerId]': 'incoming-2',
        })
        .expect(path === 'previous' ? 200 : 302)
        .expect(res => {
          expect(res.text).not.toContain('The selected incoming property is no longer available')
          if (path === 'previous') expect(res.text).toContain('There is no incoming property with seal number MISSING')
        })
      if (path === 'current') {
        await selectLocation(agent)
        await confirm(agent).expect(302)
        expect(prisonerPropertyService.createContainer).toHaveBeenCalledWith(
          expect.objectContaining({ sealNumber: 'NEW456' }),
          user.username,
        )
      }
      expect(prisonerPropertyService.receiveContainer).not.toHaveBeenCalled()
    })

    it('requires a new selection when the changed seal also has multiple matches', async () => {
      prisonerPropertyService.findIncomingContainer.mockResolvedValue([incoming, { ...incoming, id: 'incoming-2' }])
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent).expect(200)
      await agent
        .post('/prisoner/A1234BC/add-container/details')
        .type('form')
        .send({
          'containers[0][sealNumber]': 'NEW123',
          'containers[0][containerType]': 'STANDARD',
          'containers[0][incomingContainerId]': 'incoming-2',
        })
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Select which incoming property container to receive')
          expect(res.text).not.toMatch(/value="incoming-2"[^>]*checked/)
        })
    })

    it('does not create new property when a selected match disappears after a choice', async () => {
      prisonerPropertyService.findIncomingContainer.mockResolvedValue([incoming, { ...incoming, id: 'incoming-2' }])
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent).expect(200)
      prisonerPropertyService.findIncomingContainer.mockRejectedValue(notFound)
      await agent
        .post('/prisoner/A1234BC/add-container/details')
        .type('form')
        .send({
          'containers[0][sealNumber]': 'OLD123',
          'containers[0][containerType]': 'STANDARD',
          'containers[0][incomingContainerId]': 'incoming-2',
        })
        .expect(200)
        .expect(res => expect(res.text).toContain('The selected incoming property is no longer available'))
      expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()
    })

    it('rejects a stale or invalid selection instead of receiving another container', async () => {
      prisonerPropertyService.findIncomingContainer.mockResolvedValue([incoming])
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await agent
        .post('/prisoner/A1234BC/add-container/details')
        .type('form')
        .send({
          'containers[0][sealNumber]': 'OLD123',
          'containers[0][containerType]': 'STANDARD',
          'containers[0][incomingContainerId]': 'not-a-match',
        })
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Select which incoming property container to receive')
          expect(res.text).toContain('value="incoming"')
        })
      expect(prisonerPropertyService.receiveContainer).not.toHaveBeenCalled()
    })

    it('fails explicitly when the API returns an empty list', async () => {
      prisonerPropertyService.findIncomingContainer.mockResolvedValue([])
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent).expect(500)
      expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()
      expect(prisonerPropertyService.receiveContainer).not.toHaveBeenCalled()
    })

    it('does not create new property when a selected match disappears', async () => {
      prisonerPropertyService.findIncomingContainer.mockRejectedValue(notFound)
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await agent
        .post('/prisoner/A1234BC/add-container/details')
        .type('form')
        .send({
          'containers[0][sealNumber]': 'OLD123',
          'containers[0][containerType]': 'STANDARD',
          'containers[0][incomingContainerId]': 'incoming',
        })
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('The selected incoming property is no longer available')
        })
      expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()
      expect(prisonerPropertyService.receiveContainer).not.toHaveBeenCalled()
    })

    it('does not confirm an earlier draft after an unresolved selection', async () => {
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent).expect(302)
      await selectLocation(agent)
      prisonerPropertyService.findIncomingContainer.mockResolvedValue([incoming, { ...incoming, id: 'incoming-2' }])
      await enterDetails(agent).expect(200)
      await confirm(agent).expect(302).expect('location', '/prisoner/A1234BC/add-container/details')
      expect(prisonerPropertyService.receiveContainer).not.toHaveBeenCalled()
      expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()
    })

    it('allows different matches for the same previous seal but rejects selecting the same source twice', async () => {
      prisonerPropertyService.findIncomingContainer.mockResolvedValue([incoming, { ...incoming, id: 'incoming-2' }])
      const agent = request.agent(manageApp())
      await startJourney(agent)
      const submit = (secondId: string) =>
        agent.post('/prisoner/A1234BC/add-container/details').type('form').send({
          'containers[0][sealNumber]': 'NEW1',
          'containers[0][previousSealNumber]': 'OLD123',
          'containers[0][containerType]': 'STANDARD',
          'containers[0][incomingContainerId]': 'incoming',
          'containers[1][sealNumber]': 'NEW2',
          'containers[1][previousSealNumber]': 'OLD123',
          'containers[1][containerType]': 'STANDARD',
          'containers[1][incomingContainerId]': secondId,
        })
      await submit('incoming')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('This property has already been matched')
          expect(res.text).toContain('name="containers[0][incomingContainerId]"')
          expect(res.text).toContain('name="containers[1][incomingContainerId]"')
        })
      await submit('incoming-2').expect(302)
      await selectLocation(agent)
      await agent
        .post('/prisoner/A1234BC/add-container/location/1')
        .type('form')
        .send({ internalLocationId: 'box2', locationName: 'Another store' })
        .expect(302)
      await confirm(agent).expect(302)
      expect(prisonerPropertyService.receiveContainer).toHaveBeenCalledTimes(2)
      expect(prisonerPropertyService.receiveContainer).toHaveBeenCalledWith(
        'incoming',
        expect.objectContaining({ sealNumber: 'NEW1' }),
        user.username,
      )
      expect(prisonerPropertyService.receiveContainer).toHaveBeenCalledWith(
        'incoming-2',
        expect.objectContaining({ sealNumber: 'NEW2' }),
        user.username,
      )
    })

    it('preserves legacy previous-seal behavior for ambiguous matches when receipt is disabled', async () => {
      config.receiveContainersEnabled = false
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([incoming, { ...incoming, id: 'incoming-2' }])
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent, 'NEW123', 'OLD123').expect(302)
      await selectLocation(agent)
      await confirm(agent).expect(302)

      expect(prisonerPropertyService.findIncomingContainer).not.toHaveBeenCalled()
      expect(prisonerPropertyService.receiveContainer).not.toHaveBeenCalled()
      expect(prisonerPropertyService.createContainer).toHaveBeenCalledWith(
        expect.objectContaining({ sealNumber: 'NEW123', previousSealNumber: 'OLD123' }),
        user.username,
      )
    })

    it.each([403, 404, 503])(
      'does not interpret an unexpected lookup status %s as new property',
      async responseStatus => {
        prisonerPropertyService.findIncomingContainer.mockRejectedValue({ responseStatus })
        const agent = request.agent(manageApp())
        await startJourney(agent)
        await enterDetails(agent).expect(500)
        expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()
        expect(prisonerPropertyService.receiveContainer).not.toHaveBeenCalled()
      },
    )

    it('rejects duplicate source IDs even with different current seals', async () => {
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await agent
        .post('/prisoner/A1234BC/add-container/details')
        .type('form')
        .send({
          'containers[0][sealNumber]': 'ONE',
          'containers[0][previousSealNumber]': 'OLD123',
          'containers[0][containerType]': 'STANDARD',
          'containers[1][sealNumber]': 'TWO',
          'containers[1][previousSealNumber]': 'OLD123',
          'containers[1][containerType]': 'STANDARD',
        })
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('This property has already been matched')
          expect(res.text).toContain('href="#containers-1-previousSealNumber"')
        })
      expect(prisonerPropertyService.receiveContainer).not.toHaveBeenCalled()
    })

    it.each([
      [
        400,
        'The property container details or storage location are invalid. Check the container details and select a storage location with space, then try again.',
      ],
      [404, "The incoming property container could not be found. Check this person's property and try again."],
      [
        409,
        "The property container is no longer available to receive, or its seal number is already used by another container. Check this person's property before trying again.",
      ],
    ])(
      'shows a specific message for receipt status %s without creating a replacement',
      async (responseStatus, message) => {
        prisonerPropertyService.receiveContainer.mockRejectedValue({ responseStatus })
        const agent = request.agent(manageApp())
        await startJourney(agent)
        await enterDetails(agent).expect(302)
        await selectLocation(agent)
        await confirm(agent).expect(302).expect('location', '/prisoner/A1234BC/add-container/details')
        expect(flashProvider).toHaveBeenCalledWith('error', message)
        expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()
      },
    )

    it('uses the current configuration rather than a flag saved when the journey started', async () => {
      const agent = request.agent(manageApp())
      config.receiveContainersEnabled = false
      await startJourney(agent)
      config.receiveContainersEnabled = true
      await enterDetails(agent).expect(302)
      await selectLocation(agent)
      await confirm(agent).expect(302)
      expect(prisonerPropertyService.findIncomingContainer).toHaveBeenCalled()
      expect(prisonerPropertyService.receiveContainer).toHaveBeenCalled()
      expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()
    })

    it('returns to details without writing when the receipt flag is disabled after matching', async () => {
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent).expect(302)
      await selectLocation(agent)

      config.receiveContainersEnabled = false
      await confirm(agent).expect(302).expect('location', '/prisoner/A1234BC/add-container/details')
      expect(prisonerPropertyService.receiveContainer).not.toHaveBeenCalled()
      expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()

      await enterDetails(agent).expect(302)
      await selectLocation(agent)
      await confirm(agent).expect(302)
      expect(prisonerPropertyService.receiveContainer).not.toHaveBeenCalled()
      expect(prisonerPropertyService.createContainer).toHaveBeenCalledWith(
        expect.objectContaining({ sealNumber: 'OLD123', previousSealNumber: 'OLD123' }),
        user.username,
      )
    })

    it('returns to details without writing when receipt is enabled after legacy matching', async () => {
      config.receiveContainersEnabled = false
      const agent = request.agent(manageApp())
      await startJourney(agent)
      await enterDetails(agent).expect(302)
      await selectLocation(agent)

      config.receiveContainersEnabled = true
      await confirm(agent).expect(302).expect('location', '/prisoner/A1234BC/add-container/details')
      expect(prisonerPropertyService.receiveContainer).not.toHaveBeenCalled()
      expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()

      await enterDetails(agent).expect(302)
      await selectLocation(agent)
      await confirm(agent).expect(302)
      expect(prisonerPropertyService.receiveContainer).toHaveBeenCalledWith(
        'incoming',
        expect.objectContaining({ sealNumber: 'OLD123' }),
        user.username,
      )
      expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()
    })
  })

  it('renders the details form', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ prisonerName: 'John Smith' })])

    const agent = request.agent(manageApp())
    await startJourney(agent)
    return agent
      .get('/prisoner/A1234BC/add-container/details')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Add a property container')
        expect(res.text).toContain('John Smith')
        expect(res.text).toContain('current seal number')
      })
  })

  it('re-renders the details form with an error when the seal number is missing', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])

    const agent = request.agent(manageApp())
    await startJourney(agent)
    return agent
      .post('/prisoner/A1234BC/add-container/details')
      .type('form')
      .send({ 'containers[0][containerType]': 'STANDARD' })
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('There is a problem')
        expect(res.text).toContain('Enter the property container')
      })
  })

  it('re-renders the details form with an error when the seal number is longer than NOMIS allows (MAPB-1054)', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])

    const agent = request.agent(manageApp())
    await startJourney(agent)
    return agent
      .post('/prisoner/A1234BC/add-container/details')
      .type('form')
      .send({ 'containers[0][sealNumber]': 'A'.repeat(21), 'containers[0][containerType]': 'STANDARD' })
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('There is a problem')
        expect(res.text).toContain('Seal number must be 20 characters or less')
        expect(res.text).toContain('href="#containers-0-sealNumber"')
        expect(prisonerPropertyService.createContainer).not.toHaveBeenCalled()
      })
  })

  it('walks details -> location -> check -> confirm and adds the container, returning to the list', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ prisonerName: 'John Smith' })])
    prisonerPropertyService.getBoxLocations.mockResolvedValue(boxPage([box({ id: 'box1', name: 'Reception Store' })]))
    prisonerPropertyService.createContainer.mockResolvedValue(container({ id: 'newC' }))

    const agent = request.agent(manageApp())
    await startJourney(agent, 'list')

    await agent
      .post('/prisoner/A1234BC/add-container/details')
      .type('form')
      .send({ 'containers[0][sealNumber]': 'SN9', 'containers[0][containerType]': 'VALUABLES' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/add-container/location/0')

    await agent
      .get('/prisoner/A1234BC/add-container/location/0')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Select a storage location for container SN9')
        expect(res.text).toContain('Reception Store')
      })

    await agent
      .post('/prisoner/A1234BC/add-container/location/0')
      .type('form')
      .send({ internalLocationId: 'box1', locationName: 'Reception Store' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/add-container/check')

    await agent
      .get('/prisoner/A1234BC/add-container/check')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Check your answers')
        expect(res.text).toContain('SN9')
        expect(res.text).toContain('Reception Store')
        expect(res.text).toContain('Valuables')
      })

    await agent
      .post('/prisoner/A1234BC/add-container/confirm')
      .type('form')
      .send({})
      .expect(302)
      .expect('location', '/')

    expect(prisonerPropertyService.createContainer).toHaveBeenCalledWith(
      expect.objectContaining({
        prisonerNumber: 'A1234BC',
        prisonId: 'MDI',
        containerType: 'VALUABLES',
        sealNumber: 'SN9',
        internalLocationId: 'box1',
      }),
      user.username,
    )
    expect(flashProvider).toHaveBeenCalledWith('success', 'Property container added')
    expect(auditService.logAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CREATE_PROPERTY_CONTAINER',
        subjectId: 'A1234BC',
        details: { count: 1 },
      }),
      { throwOnError: false, logOnError: true },
    )
  })

  it.each([null, 'TRANSFERRED'] as const)(
    'automatically links a matching incoming seal through confirmation (removal outcome %s)',
    async removalOutcome => {
      withActiveCaseload()
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
        container({
          prisonId: 'LEI',
          prisonerCurrentPrisonId: 'MDI',
          currentSealNumber: 'IncomingSeal',
          prisonName: 'Leeds (HMP)',
          removalOutcome,
          receivingPrisonId: 'MDI',
        }),
      ])
      prisonerPropertyService.createContainer.mockResolvedValue(container({ id: 'receiving' }))

      const agent = request.agent(manageApp())
      await agent
        .get('/prisoner/A1234BC')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Property due to be transferred in')
          expect(res.text).toContain('IncomingSeal')
        })
      await startJourney(agent)
      await agent
        .post('/prisoner/A1234BC/add-container/details')
        .type('form')
        .send({ 'containers[0][sealNumber]': ' incomingseal ', 'containers[0][containerType]': 'STANDARD' })
        .expect(302)
        .expect('location', '/prisoner/A1234BC/add-container/location/0')
      await agent
        .post('/prisoner/A1234BC/add-container/location/0')
        .type('form')
        .send({ internalLocationId: 'box1', locationName: 'Reception Store' })
        .expect(302)
      await agent
        .get('/prisoner/A1234BC/add-container/check')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Matched to property due in from Leeds (HMP)')
          expect(res.text).not.toContain('Previous seal number')
          expect(res.text).not.toContain('data-qa="retained-details-0"')
        })
      await agent.post('/prisoner/A1234BC/add-container/confirm').type('form').send({}).expect(302)

      expect(prisonerPropertyService.createContainer).toHaveBeenCalledTimes(1)
      expect(prisonerPropertyService.createContainer).toHaveBeenCalledWith(
        expect.objectContaining({
          sealNumber: 'incomingseal',
          previousSealNumber: 'IncomingSeal',
          prisonId: 'MDI',
          internalLocationId: 'box1',
        }),
        user.username,
      )
    },
  )

  it('honours an explicit previous seal even when the current seal matches other incoming property', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ id: 'automatic', prisonId: 'LEI', currentSealNumber: 'CURRENT' }),
      container({ id: 'explicit', prisonId: 'BRI', currentSealNumber: 'PREVIOUS' }),
    ])
    prisonerPropertyService.createContainer.mockResolvedValue(container({ id: 'received' }))
    const agent = request.agent(manageApp())
    await startJourney(agent)
    await agent
      .post('/prisoner/A1234BC/add-container/details')
      .type('form')
      .send({
        'containers[0][sealNumber]': 'CURRENT',
        'containers[0][previousSealNumber]': 'PREVIOUS',
        'containers[0][containerType]': 'STANDARD',
      })
      .expect(302)
    await agent
      .post('/prisoner/A1234BC/add-container/location/0')
      .type('form')
      .send({
        internalLocationId: 'box1',
        locationName: 'Reception Store',
      })
      .expect(302)
    await agent
      .get('/prisoner/A1234BC/add-container/check')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Previous seal number')
        expect(res.text).toContain('PREVIOUS')
        expect(res.text).not.toContain('Matched to property due in')
      })
    await agent.post('/prisoner/A1234BC/add-container/confirm').type('form').send({}).expect(302)
    expect(prisonerPropertyService.createContainer).toHaveBeenCalledWith(
      expect.objectContaining({ sealNumber: 'CURRENT', previousSealNumber: 'PREVIOUS' }),
      user.username,
    )
  })

  it('does not match a container in transit to a different prison', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ prisonId: 'MDI', currentSealNumber: 'LOCAL' }),
      container({
        prisonId: 'LEI',
        currentSealNumber: 'ELSEWHERE',
        removalOutcome: 'TRANSFERRED',
        receivingPrisonId: 'IWI',
        prisonerCurrentPrisonId: 'IWI',
      }),
    ])
    prisonerPropertyService.createContainer.mockResolvedValue(container({ id: 'new' }))
    const agent = request.agent(manageApp())
    await startJourney(agent)
    await agent
      .post('/prisoner/A1234BC/add-container/details')
      .type('form')
      .send({
        'containers[0][sealNumber]': 'ELSEWHERE',
        'containers[0][containerType]': 'STANDARD',
      })
      .expect(302)
    await agent
      .post('/prisoner/A1234BC/add-container/location/0')
      .type('form')
      .send({
        internalLocationId: 'box1',
        locationName: 'Reception Store',
      })
      .expect(302)
    await agent.post('/prisoner/A1234BC/add-container/confirm').type('form').send({}).expect(302)
    expect(prisonerPropertyService.createContainer).toHaveBeenCalledWith(
      expect.objectContaining({ sealNumber: 'ELSEWHERE', previousSealNumber: undefined }),
      user.username,
    )
  })

  it('does not automatically link property already held here or removed property', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ currentSealNumber: 'LOCAL' }),
      container({ prisonId: 'LEI', currentSealNumber: 'REMOVED', removalOutcome: 'RETURNED' }),
    ])
    prisonerPropertyService.createContainer.mockResolvedValue(container({ id: 'newC' }))
    const agent = request.agent(manageApp())
    await startJourney(agent)
    await agent
      .post('/prisoner/A1234BC/add-container/details')
      .type('form')
      .send({
        'containers[0][sealNumber]': 'LOCAL',
        'containers[0][containerType]': 'STANDARD',
        'containers[1][sealNumber]': 'REMOVED',
        'containers[1][containerType]': 'STANDARD',
      })
      .expect(302)
    await agent
      .post('/prisoner/A1234BC/add-container/location/0')
      .type('form')
      .send({ internalLocationId: 'box1', locationName: 'Reception Store' })
      .expect(302)
    await agent
      .post('/prisoner/A1234BC/add-container/location/1')
      .type('form')
      .send({ internalLocationId: 'box1', locationName: 'Reception Store' })
      .expect(302)
    await agent.post('/prisoner/A1234BC/add-container/confirm').type('form').send({}).expect(302)
    expect(prisonerPropertyService.createContainer).toHaveBeenCalledTimes(2)
    for (const [body] of prisonerPropertyService.createContainer.mock.calls) {
      expect(body.previousSealNumber).toBeUndefined()
    }
  })

  it('shows a Manage storage locations button on the location page for a location admin, returning here', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ prisonerName: 'John Smith' })])
    prisonerPropertyService.getBoxLocations.mockResolvedValue(boxPage([box({ id: 'box1', name: 'Reception Store' })]))

    const agent = request.agent(locationAdminManageApp())
    await startJourney(agent)
    await agent
      .post('/prisoner/A1234BC/add-container/details')
      .type('form')
      .send({ 'containers[0][sealNumber]': 'SN9', 'containers[0][containerType]': 'VALUABLES' })
      .expect(302)

    await agent
      .get('/prisoner/A1234BC/add-container/location/0')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('data-qa="manage-locations"')
        expect(res.text).toContain(
          `/admin/locations?returnTo=${encodeURIComponent('/prisoner/A1234BC/add-container/location/0')}`,
        )
      })
  })

  it('hides the Manage storage locations button from a user without the location-admin role', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ prisonerName: 'John Smith' })])
    prisonerPropertyService.getBoxLocations.mockResolvedValue(boxPage([box({ id: 'box1', name: 'Reception Store' })]))

    const agent = request.agent(manageApp())
    await startJourney(agent)
    await agent
      .post('/prisoner/A1234BC/add-container/details')
      .type('form')
      .send({ 'containers[0][sealNumber]': 'SN9', 'containers[0][containerType]': 'VALUABLES' })
      .expect(302)

    await agent
      .get('/prisoner/A1234BC/add-container/location/0')
      .expect(200)
      .expect(res => expect(res.text).not.toContain('data-qa="manage-locations"'))
  })

  it('adds multiple containers in one journey, routing excess through the where-stored step', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.getBoxLocations.mockResolvedValue(boxPage([box({ id: 'box1', name: 'Reception Store' })]))
    prisonerPropertyService.createContainer.mockResolvedValue(container({ id: 'newC' }))

    const agent = request.agent(manageApp())
    await startJourney(agent)

    // Two containers: a Standard (needs a location) and an Excess (chooses where it is stored).
    await agent
      .post('/prisoner/A1234BC/add-container/details')
      .type('form')
      .send({
        'containers[0][sealNumber]': 'SN1',
        'containers[0][containerType]': 'STANDARD',
        'containers[1][sealNumber]': 'SN2',
        'containers[1][containerType]': 'EXCESS',
      })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/add-container/location/0')

    // Container 0 gets a location; then the excess container 1 is asked where it is stored.
    await agent
      .post('/prisoner/A1234BC/add-container/location/0')
      .type('form')
      .send({ internalLocationId: 'box1', locationName: 'Reception Store' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/add-container/where-stored/1')

    // The excess container goes off-site to Branston, then straight to check.
    await agent
      .post('/prisoner/A1234BC/add-container/where-stored/1')
      .type('form')
      .send({ storageChoice: 'branston' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/add-container/check')

    await agent.post('/prisoner/A1234BC/add-container/confirm').type('form').send({}).expect(302)

    expect(prisonerPropertyService.createContainer).toHaveBeenCalledTimes(2)
    // several containers are counted rather than pluralised with "(s)"
    expect(flashProvider).toHaveBeenCalledWith('success', '2 property containers added')
    expect(prisonerPropertyService.createContainer).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ sealNumber: 'SN1', containerType: 'STANDARD', internalLocationId: 'box1' }),
      user.username,
    )
    expect(prisonerPropertyService.createContainer).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        sealNumber: 'SN2',
        containerType: 'EXCESS',
        internalLocationId: undefined,
        locationType: 'BRANSTON',
      }),
      user.username,
    )
  })

  it('lets an excess container be added into a prison location via the where-stored step', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.getBoxLocations.mockResolvedValue(boxPage([box({ id: 'box1', name: 'Reception Store' })]))
    prisonerPropertyService.createContainer.mockResolvedValue(container({ id: 'newC' }))

    const agent = request.agent(manageApp())
    await startJourney(agent)

    await agent
      .post('/prisoner/A1234BC/add-container/details')
      .type('form')
      .send({ 'containers[0][sealNumber]': 'EX1', 'containers[0][containerType]': 'EXCESS' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/add-container/where-stored/0')

    await agent
      .post('/prisoner/A1234BC/add-container/where-stored/0')
      .type('form')
      .send({ storageChoice: 'internal' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/add-container/location/0')

    await agent
      .post('/prisoner/A1234BC/add-container/location/0')
      .type('form')
      .send({ internalLocationId: 'box1', locationName: 'Reception Store' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/add-container/check')

    await agent.post('/prisoner/A1234BC/add-container/confirm').type('form').send({}).expect(302)

    expect(prisonerPropertyService.createContainer).toHaveBeenCalledWith(
      expect.objectContaining({
        sealNumber: 'EX1',
        containerType: 'EXCESS',
        internalLocationId: 'box1',
        locationType: undefined,
      }),
      user.username,
    )
  })

  it('appends an empty block on "Add another" without validating', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])

    const agent = request.agent(manageApp())
    await startJourney(agent)
    return agent
      .post('/prisoner/A1234BC/add-container/details')
      .type('form')
      .send({ 'containers[0][sealNumber]': 'SN1', 'containers[0][containerType]': 'STANDARD', action: 'addAnother' })
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Add another property container')
        expect(res.text).not.toContain('There is a problem')
        expect(res.text).toContain('value="SN1"')
      })
  })

  it('redirects back to details with an error when a seal number is already in use (409)', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.getBoxLocations.mockResolvedValue(boxPage([box({})]))
    prisonerPropertyService.createContainer.mockRejectedValue({ responseStatus: 409 })

    const agent = request.agent(manageApp())
    await startJourney(agent)
    await agent
      .post('/prisoner/A1234BC/add-container/details')
      .type('form')
      .send({ 'containers[0][sealNumber]': 'SN9', 'containers[0][containerType]': 'STANDARD' })
    await agent
      .post('/prisoner/A1234BC/add-container/location/0')
      .type('form')
      .send({ internalLocationId: 'box1', locationName: 'Reception Store' })

    await agent
      .post('/prisoner/A1234BC/add-container/confirm')
      .type('form')
      .send({})
      .expect(302)
      .expect('location', '/prisoner/A1234BC/add-container/details')

    expect(flashProvider).toHaveBeenCalledWith('error', expect.stringContaining('seal number'))
  })

  it('shows the success banner on the person view from a flash message', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    flashProvider.mockReturnValueOnce(['Property container added'])

    return request(manageApp())
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Property container added')
      })
  })
})

describe('Remove container journey - access control', () => {
  // The person view offers one action, Manage; the remove journey is entered from that screen, which the
  // change-form test above proves still links to '/remove-container/c1?from=person'.
  it('reaches the journey through the Manage link on the person view, not a link of its own', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])

    return request(manageApp())
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('/prisoner/A1234BC/change-container/c1?from=person')
        expect(res.text).toContain('data-qa="manage-link"')
        expect(res.text).not.toContain('/remove-container/')
      })
  })

  it('forbids the journey for a user without the manage role', async () => {
    withActiveCaseload()

    return request(app)
      .get('/prisoner/A1234BC/remove-container/c1')
      .expect(403)
      .expect(() => {
        expect(userService.getActiveCaseload).not.toHaveBeenCalled()
      })
  })
})

describe('Remove container journey - steps', () => {
  it('renders the reason screen with the container details and reasons', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ currentSealNumber: 'SN0001', currentStatus: 'DISPOSAL_REQUIRED' }),
    ])
    prisonerPropertyService.getActivePrisons.mockResolvedValue([
      { prisonId: 'BXI', prisonName: 'Brixton (HMP)' },
      { prisonId: 'LEI', prisonName: 'Leeds (HMP)' },
      { prisonId: 'MDI', prisonName: 'Moorland (HMP & YOI)' },
    ])

    return request(manageApp())
      .get('/prisoner/A1234BC/remove-container/c1?from=list')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Remove property container SN0001')
        expect(res.text).toContain('Why are you removing this property container record?')
        expect(res.text).toContain('The property was returned')
        expect(res.text).toContain('The property was disposed of')
        expect(res.text).toContain('The record was created in error')
        expect(res.text).toContain('Due for disposal')
        expect(res.text).toMatch(/value="TRANSFERRED"[^>]*data-aria-controls="conditional-outcome-3"/)
        expect(res.text).toMatch(
          /class="govuk-radios__conditional govuk-radios__conditional--hidden" id="conditional-outcome-3"/,
        )
        const conditional = res.text.slice(
          res.text.indexOf('id="conditional-outcome-3"'),
          res.text.indexOf('value="CREATED_IN_ERROR"'),
        )
        expect(conditional).toContain('name="receivingEstablishment"')
        expect(conditional).toMatch(/<option value="">\s*Select an establishment\s*<\/option>/)
        expect(conditional).toContain('Leeds (HMP)')
        expect(conditional).toContain('Brixton (HMP)')
        expect(conditional.indexOf('Brixton (HMP)')).toBeLessThan(conditional.indexOf('Leeds (HMP)'))
        expect(conditional).not.toContain('value="MDI"')
        expect(prisonerPropertyService.getAllAgencies).not.toHaveBeenCalled()
      })
  })

  it('shows the prisoner’s current location (not the container’s prison) as the establishment', async () => {
    withActiveCaseload()
    // Container is stored at Moorland but the prisoner has transferred out and is in transit.
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({
        prisonName: 'Moorland (HMP & YOI)',
        prisonerCurrentPrisonName: null,
        prisonerMovementStatus: 'IN_TRANSIT',
      }),
    ])

    return request(manageApp())
      .get('/prisoner/A1234BC/remove-container/c1?from=person')
      .expect(200)
      .expect(res => {
        const summary = res.text.slice(res.text.indexOf('data-qa="prisoner-summary"'))
        expect(summary).toContain('Transferring')
        expect(summary).not.toContain('Moorland (HMP & YOI)')
      })
  })

  it('404s when the container is not found for the prisoner', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ id: 'other' })])

    return request(manageApp()).get('/prisoner/A1234BC/remove-container/c1').expect(404)
  })

  it('404s when the container is held at another establishment (MAPB-860)', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ prisonId: 'LEI' })])

    return request(manageApp()).get('/prisoner/A1234BC/remove-container/c1').expect(404)
  })

  it('404s when the container has already been removed', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ removalOutcome: 'RETURNED' })])

    return request(manageApp()).get('/prisoner/A1234BC/remove-container/c1').expect(404)
  })

  it('re-renders the reason screen with an error when no reason is chosen', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])

    const agent = request.agent(manageApp())
    await agent.get('/prisoner/A1234BC/remove-container/c1')
    return agent
      .post('/prisoner/A1234BC/remove-container/c1')
      .type('form')
      .send({})
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('There is a problem')
        expect(res.text).toContain('Select why you are removing')
      })
  })

  it('shows an error when transfer is selected but no receiving establishment is chosen', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.getActivePrisons.mockResolvedValue([
      { prisonId: 'LEI', prisonName: 'Leeds (HMP)' },
      { prisonId: 'BXI', prisonName: 'Brixton (HMP)' },
    ])

    const agent = request.agent(manageApp())
    await agent.get('/prisoner/A1234BC/remove-container/c1')
    return agent
      .post('/prisoner/A1234BC/remove-container/c1')
      .type('form')
      .send({ outcome: 'TRANSFERRED' })
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('There is a problem')
        expect(res.text).toContain('Select the establishment where the property container is being sent to')
        expect(res.text).toMatch(/value="TRANSFERRED"[^>]*checked/)
        expect(res.text).toContain('class="govuk-radios__conditional" id="conditional-outcome-3"')
        expect(res.text).toContain('href="#receivingEstablishment"')
      })
  })

  it.each(['MDI', 'UNKNOWN'])('rejects a destination outside the selectable active prisons: %s', async destination => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.getActivePrisons.mockResolvedValue([
      { prisonId: 'MDI', prisonName: 'Moorland (HMP & YOI)' },
      { prisonId: 'LEI', prisonName: 'Leeds (HMP)' },
    ])

    await request(manageApp())
      .post('/prisoner/A1234BC/remove-container/c1')
      .type('form')
      .send({ outcome: 'TRANSFERRED', receivingEstablishment: destination })
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Select the establishment where the property container is being sent to')
        expect(prisonerPropertyService.removeContainer).not.toHaveBeenCalled()
      })
  })

  it('surfaces an active-prisons lookup failure instead of rendering an empty dropdown', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.getActivePrisons.mockRejectedValue(new Error('Active prisons unavailable'))

    await request(manageApp()).get('/prisoner/A1234BC/remove-container/c1').expect(500)
  })

  it('walks reason -> check -> confirm for a return and returns to the person view', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ currentSealNumber: 'SN0001' })])
    prisonerPropertyService.removeContainer.mockResolvedValue(container({}))

    const agent = request.agent(manageApp())

    await agent.get('/prisoner/A1234BC/remove-container/c1?from=person').expect(200)

    await agent
      .post('/prisoner/A1234BC/remove-container/c1')
      .type('form')
      .send({ outcome: 'RETURNED' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/remove-container/c1/check')

    await agent
      .get('/prisoner/A1234BC/remove-container/c1/check')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Check your answers')
        expect(res.text).toContain('Returned')
        expect(res.text).toContain('Date property returned')
        const summary = res.text.match(/<dl[^>]*data-qa="container-summary"[^>]*>[\s\S]*?<\/dl>/)?.[0]
        expect(summary).toBeDefined()
        expect(summary?.match(/class="govuk-summary-list__row"/g)).toHaveLength(5)
        expect(summary).not.toContain('Receiving establishment')
      })

    await agent
      .post('/prisoner/A1234BC/remove-container/c1/confirm')
      .type('form')
      .send({})
      .expect(302)
      .expect('location', '/prisoner/A1234BC')

    expect(prisonerPropertyService.removeContainer).toHaveBeenCalledWith(
      'c1',
      { outcome: 'RETURNED', toPrisonId: undefined },
      user.username,
    )
    expect(flashProvider).toHaveBeenCalledWith('success', 'Property container removed')
    expect(auditService.logAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'DELETE_PROPERTY_CONTAINER',
        subjectId: 'A1234BC',
        details: { containerId: 'c1', outcome: 'RETURNED' },
      }),
      { throwOnError: false, logOnError: true },
    )
  })

  it('returns to the establishment list when the journey started there', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.removeContainer.mockResolvedValue(container({}))

    const agent = request.agent(manageApp())
    await agent.get('/prisoner/A1234BC/remove-container/c1?from=list')
    await agent.post('/prisoner/A1234BC/remove-container/c1').type('form').send({ outcome: 'DISPOSED' })
    await agent
      .post('/prisoner/A1234BC/remove-container/c1/confirm')
      .type('form')
      .send({})
      .expect(302)
      .expect('location', '/')
  })

  it('transfers straight to check when the prisoner has been received at the selected prison', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({
        prisonerCurrentPrisonId: 'LEI',
        prisonerCurrentPrisonName: 'Leeds (HMP)',
        prisonerMovementStatus: 'IN_ESTABLISHMENT',
      }),
    ])
    prisonerPropertyService.getActivePrisons.mockResolvedValue([
      { prisonId: 'LEI', prisonName: 'Leeds (HMP)' },
      { prisonId: 'BXI', prisonName: 'Brixton (HMP)' },
    ])
    prisonerPropertyService.removeContainer.mockResolvedValue(container({}))

    const agent = request.agent(manageApp())
    await agent.get('/prisoner/A1234BC/remove-container/c1?from=person')
    await agent
      .post('/prisoner/A1234BC/remove-container/c1')
      .type('form')
      .send({ outcome: 'TRANSFERRED', receivingEstablishment: 'LEI' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/remove-container/c1/check')

    await agent.post('/prisoner/A1234BC/remove-container/c1/confirm').type('form').send({}).expect(302)

    expect(prisonerPropertyService.removeContainer).toHaveBeenCalledWith(
      'c1',
      { outcome: 'TRANSFERRED', toPrisonId: 'LEI' },
      user.username,
    )
  })

  it('allows transfer even when the prisoner has not been received into the destination', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({
        prisonerName: 'John Smith',
        prisonerCurrentPrisonId: 'MDI',
        prisonerMovementStatus: 'IN_ESTABLISHMENT',
      }),
    ])
    prisonerPropertyService.getActivePrisons.mockResolvedValue([
      { prisonId: 'MDI', prisonName: 'Moorland (HMP & YOI)' },
      { prisonId: 'LEI', prisonName: 'Leeds (HMP)' },
    ])
    prisonerPropertyService.removeContainer.mockResolvedValue(container({}))

    const agent = request.agent(manageApp())
    await agent.get('/prisoner/A1234BC/remove-container/c1?from=person')
    await agent
      .post('/prisoner/A1234BC/remove-container/c1')
      .type('form')
      .send({ outcome: 'TRANSFERRED', receivingEstablishment: 'LEI' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/remove-container/c1/interruption')

    await agent
      .get('/prisoner/A1234BC/remove-container/c1/interruption')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('John Smith has not been received into Leeds (HMP)')
        expect(res.text).toContain('Continue if you know the person and property will both be moved at the same time.')
        expect(res.text).toContain('/prisoner/A1234BC/remove-container/c1/check')
      })

    await agent
      .get('/prisoner/A1234BC/remove-container/c1/check')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Check your answers')
        const summary = res.text.match(/<dl[^>]*data-qa="container-summary"[^>]*>[\s\S]*?<\/dl>/)?.[0]
        expect(summary).toBeDefined()
        expect(summary?.match(/class="govuk-summary-list__row"/g)).toHaveLength(6)
        expect(summary).toContain('Seal number')
        expect(summary).toContain('Property type')
        expect(summary).toContain('Disposal date')
        expect(summary).toContain('Date property transferred')
        expect(summary).toContain('Property status')
        expect(summary).toContain('Receiving establishment')
        expect(summary).toContain('Leeds (HMP)')
      })

    await agent
      .post('/prisoner/A1234BC/remove-container/c1/confirm')
      .type('form')
      .send({})
      .expect(302)
      .expect('location', '/prisoner/A1234BC')

    expect(prisonerPropertyService.removeContainer).toHaveBeenCalledWith(
      'c1',
      { outcome: 'TRANSFERRED', toPrisonId: 'LEI' },
      user.username,
    )
  })

  it.each([
    ['IN_ESTABLISHMENT', 'BXI'],
    ['IN_TRANSIT', 'LEI'],
    [null, null],
  ] as const)(
    'shows the interruption when movement status is %s and current establishment is %s',
    async (prisonerMovementStatus, prisonerCurrentPrisonId) => {
      withActiveCaseload()
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
        container({ prisonerMovementStatus, prisonerCurrentPrisonId }),
      ])
      prisonerPropertyService.getActivePrisons.mockResolvedValue([{ prisonId: 'LEI', prisonName: 'Leeds (HMP)' }])

      const agent = request.agent(manageApp())
      await agent.get('/prisoner/A1234BC/remove-container/c1')
      await agent
        .post('/prisoner/A1234BC/remove-container/c1')
        .type('form')
        .send({ outcome: 'TRANSFERRED', receivingEstablishment: 'LEI' })
        .expect(302)
        .expect('location', '/prisoner/A1234BC/remove-container/c1/interruption')
    },
  )

  it('redirects an interruption request without a transfer journey to the reason page', async () => {
    withActiveCaseload()
    await request(manageApp())
      .get('/prisoner/A1234BC/remove-container/c1/interruption')
      .expect(302)
      .expect('location', '/prisoner/A1234BC/remove-container/c1')
  })
})

describe('Combine containers journey', () => {
  const twoContainers = () => [
    container({ id: 'c1', currentSealNumber: 'SN0001' }),
    container({ id: 'c2', currentSealNumber: 'SN0002' }),
  ]

  it('renders the combine form (posting to the start route) for a user with the manage role', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue(twoContainers())

    return request(manageApp())
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('action="/prisoner/A1234BC/combine"')
        expect(res.text).toContain('Combine selected property containers')
      })
  })

  it('renders the combine button above the property table', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue(twoContainers())

    return request(manageApp())
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text.indexOf('data-qa="combine-selected"')).toBeLessThan(
          res.text.indexOf('data-qa="in-establishment"'),
        )
      })
  })

  it('hides the combine button and checkboxes when the person has only one container', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ id: 'c1', currentSealNumber: 'SN0001' }),
    ])

    return request(manageApp())
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        // combining needs two, so offering it for one would start a journey that cannot finish
        expect(res.text).not.toContain('Combine selected property containers')
        expect(res.text).not.toContain('name="containerIds"')
        expect(res.text).not.toContain('id="select-all"')
        // the per-container Manage link is unaffected
        expect(res.text).toContain('data-qa="manage-link"')
      })
  })

  it('forbids the journey for a user without the manage role', async () => {
    withActiveCaseload()

    return request(app)
      .post('/prisoner/A1234BC/combine')
      .type('form')
      .send({ containerIds: ['c1', 'c2'] })
      .expect(403)
      .expect(() => {
        expect(userService.getActiveCaseload).not.toHaveBeenCalled()
      })
  })

  it('redirects back to the person view with an error when fewer than two are selected', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue(twoContainers())

    await request(manageApp())
      .post('/prisoner/A1234BC/combine')
      .type('form')
      .send({ containerIds: 'c1' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC')

    expect(flashProvider).toHaveBeenCalledWith('error', expect.stringContaining('two or more'))
  })

  it('walks start -> details -> location -> check -> confirm and combines the containers', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue(twoContainers())
    prisonerPropertyService.getBoxLocations.mockResolvedValue(boxPage([box({ id: 'box1', name: 'Reception Store' })]))
    prisonerPropertyService.combineContainers.mockResolvedValue(container({ id: 'newC' }))

    const agent = request.agent(manageApp())

    await agent
      .post('/prisoner/A1234BC/combine')
      .type('form')
      .send({ containerIds: ['c1', 'c2'] })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/combine/details')

    await agent
      .get('/prisoner/A1234BC/combine/details')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Combine containers')
        expect(res.text).toContain('SN0001')
        expect(res.text).toContain('SN0002')
      })

    await agent
      .post('/prisoner/A1234BC/combine/details')
      .type('form')
      .send({ sealNumber: 'NEW9', containerType: 'STANDARD' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/combine/location')

    await agent
      .post('/prisoner/A1234BC/combine/location')
      .type('form')
      .send({ internalLocationId: 'box1', locationName: 'Reception Store' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/combine/check')

    await agent
      .get('/prisoner/A1234BC/combine/check')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Check your answers')
        expect(res.text).toContain('NEW9')
        expect(res.text).toContain('Reception Store')
      })

    await agent
      .post('/prisoner/A1234BC/combine/confirm')
      .type('form')
      .send({})
      .expect(302)
      .expect('location', '/prisoner/A1234BC')

    expect(prisonerPropertyService.combineContainers).toHaveBeenCalledWith(
      {
        sourceContainerIds: ['c1', 'c2'],
        containerType: 'STANDARD',
        sealNumber: 'NEW9',
        internalLocationId: 'box1',
        locationType: 'INTERNAL',
      },
      user.username,
    )
    expect(flashProvider).toHaveBeenCalledWith('success', 'Property containers combined')
    expect(auditService.logAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'CREATE_COMBINED_PROPERTY_CONTAINER',
        subjectId: 'A1234BC',
        details: { containerId: 'newC', sourceContainerIds: ['c1', 'c2'] },
      }),
      { throwOnError: false, logOnError: true },
    )
  })

  it('re-renders the combine form with an error when the seal number is longer than NOMIS allows (MAPB-1054)', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue(twoContainers())

    const agent = request.agent(manageApp())
    await agent
      .post('/prisoner/A1234BC/combine')
      .type('form')
      .send({ containerIds: ['c1', 'c2'] })
      .expect(302)

    return agent
      .post('/prisoner/A1234BC/combine/details')
      .type('form')
      .send({ sealNumber: 'A'.repeat(21), containerType: 'STANDARD' })
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('There is a problem')
        expect(res.text).toContain('Seal number must be 20 characters or less')
      })
  })

  describe('returning the combined container to a source location', () => {
    // Three sources across two locations: 230 holds two of them, 201 the third.
    const locatedSources = () => [
      container({
        id: 'c1',
        currentSealNumber: 'SN0001',
        currentLocation: 'loc-230',
        locationDescription: 'Shelf 230',
      }),
      container({
        id: 'c2',
        currentSealNumber: 'SN0002',
        currentLocation: 'loc-201',
        locationDescription: 'Shelf 201',
      }),
      container({
        id: 'c3',
        currentSealNumber: 'SN0003',
        currentLocation: 'loc-230',
        locationDescription: 'Shelf 230',
      }),
    ]

    const locationChoiceValues = (html: string) =>
      [...html.matchAll(/name="locationChoice" type="radio" value="([^"]+)"/g)].map(m => m[1])
    const checkedLocationChoice = (html: string) =>
      html.match(/name="locationChoice" type="radio" value="([^"]+)" checked/)?.[1]

    const startCombine = async () => {
      const agent = request.agent(manageApp())
      await agent
        .post('/prisoner/A1234BC/combine')
        .type('form')
        .send({ containerIds: ['c1', 'c2', 'c3'] })
      return agent
    }

    beforeEach(() => {
      withActiveCaseload()
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue(locatedSources())
      prisonerPropertyService.combineContainers.mockResolvedValue(container({ id: 'newC' }))
    })

    it('offers each source location once, and a new location', async () => {
      const agent = await startCombine()

      await agent
        .get('/prisoner/A1234BC/combine/details')
        .expect(200)
        .expect(res => {
          expect(locationChoiceValues(res.text)).toEqual(['loc-230', 'loc-201', 'new'])
          expect(res.text).toMatch(/for="locationChoice">\s*Shelf 230\s*</)
          expect(checkedLocationChoice(res.text)).toBeUndefined()
        })
    })

    it('goes straight to check your answers and combines into the chosen source location', async () => {
      const agent = await startCombine()

      await agent
        .post('/prisoner/A1234BC/combine/details')
        .type('form')
        .send({ sealNumber: 'NEW9', containerType: 'STANDARD', locationChoice: 'loc-201' })
        .expect(302)
        .expect('location', '/prisoner/A1234BC/combine/check')

      await agent
        .get('/prisoner/A1234BC/combine/check')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Shelf 201')
          expect(res.text).toMatch(/<a href="\/prisoner\/A1234BC\/combine\/details" class="govuk-back-link">/)
        })

      await agent.post('/prisoner/A1234BC/combine/confirm').type('form').send({}).expect(302)

      expect(prisonerPropertyService.getBoxLocations).not.toHaveBeenCalled()
      expect(prisonerPropertyService.combineContainers).toHaveBeenCalledWith(
        {
          sourceContainerIds: ['c1', 'c2', 'c3'],
          containerType: 'STANDARD',
          sealNumber: 'NEW9',
          internalLocationId: 'loc-201',
          locationType: 'INTERNAL',
        },
        user.username,
      )
    })

    it('keeps the chosen source location selected when returning to the details page', async () => {
      const agent = await startCombine()
      await agent
        .post('/prisoner/A1234BC/combine/details')
        .type('form')
        .send({ sealNumber: 'NEW9', containerType: 'STANDARD', locationChoice: 'loc-201' })

      await agent
        .get('/prisoner/A1234BC/combine/details')
        .expect(200)
        .expect(res => {
          expect(checkedLocationChoice(res.text)).toBe('loc-201')
        })
    })

    it('goes on to choose a location when a new storage location is chosen', async () => {
      const agent = await startCombine()

      await agent
        .post('/prisoner/A1234BC/combine/details')
        .type('form')
        .send({ sealNumber: 'NEW9', containerType: 'STANDARD', locationChoice: 'new' })
        .expect(302)
        .expect('location', '/prisoner/A1234BC/combine/location')
    })

    it('replaces a source location with a new one when the user changes their answer', async () => {
      prisonerPropertyService.getBoxLocations.mockResolvedValue(boxPage([box({ id: 'box1', name: 'Reception Store' })]))
      const agent = await startCombine()
      await agent
        .post('/prisoner/A1234BC/combine/details')
        .type('form')
        .send({ sealNumber: 'NEW9', containerType: 'STANDARD', locationChoice: 'loc-201' })

      await agent
        .post('/prisoner/A1234BC/combine/details')
        .type('form')
        .send({ sealNumber: 'NEW9', containerType: 'STANDARD', locationChoice: 'new' })
        .expect(302)
        .expect('location', '/prisoner/A1234BC/combine/location')
    })

    it('asks for a storage location when none is chosen', async () => {
      const agent = await startCombine()

      await agent
        .post('/prisoner/A1234BC/combine/details')
        .type('form')
        .send({ sealNumber: 'NEW9', containerType: 'STANDARD' })
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('href="#locationChoice">Select a storage location</a>')
          expect(res.text).toContain('value="NEW9"')
        })
    })

    it('does not ask for a storage location on the details page for excess property', async () => {
      const agent = await startCombine()

      // Excess chooses where it is stored on the next step instead.
      await agent
        .post('/prisoner/A1234BC/combine/details')
        .type('form')
        .send({ sealNumber: 'NEW9', containerType: 'EXCESS' })
        .expect(302)
        .expect('location', '/prisoner/A1234BC/combine/where-stored')
    })
  })

  describe('excess property', () => {
    // Two sources: c1 on Shelf 230, c2 off-site at Branston (no prison location to go back to).
    const excessSources = () => [
      container({
        id: 'c1',
        currentSealNumber: 'SN0001',
        currentLocation: 'loc-230',
        locationDescription: 'Shelf 230',
      }),
      container({ id: 'c2', currentSealNumber: 'SN0002', currentLocation: null, currentLocationType: 'BRANSTON' }),
    ]

    const storageChoiceValues = (html: string) =>
      [...html.matchAll(/name="storageChoice" type="radio" value="([^"]+)"/g)].map(m => m[1])
    const checkedStorageChoice = (html: string) =>
      html.match(/name="storageChoice" type="radio" value="([^"]+)" checked/)?.[1]

    const startExcessCombine = async () => {
      const agent = request.agent(manageApp())
      await agent
        .post('/prisoner/A1234BC/combine')
        .type('form')
        .send({ containerIds: ['c1', 'c2'] })
      await agent
        .post('/prisoner/A1234BC/combine/details')
        .type('form')
        .send({ sealNumber: 'NEW9', containerType: 'EXCESS' })
        .expect(302)
        .expect('location', '/prisoner/A1234BC/combine/where-stored')
      return agent
    }

    beforeEach(() => {
      withActiveCaseload()
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue(excessSources())
      prisonerPropertyService.combineContainers.mockResolvedValue(container({ id: 'newC' }))
    })

    it('asks where it is stored: Branston, a source prison location, or a new one', async () => {
      const agent = await startExcessCombine()

      await agent
        .get('/prisoner/A1234BC/combine/where-stored')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Where is excess property container NEW9 stored?')
          expect(storageChoiceValues(res.text)).toEqual(['branston', 'loc-230', 'new'])
          expect(res.text).toContain('A new storage location')
          expect(checkedStorageChoice(res.text)).toBeUndefined()
        })
    })

    it('offers "A location in this prison" when no source is held in a prison location', async () => {
      prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
        container({ id: 'c1', currentSealNumber: 'SN0001', currentLocation: null, currentLocationType: 'BRANSTON' }),
        container({ id: 'c2', currentSealNumber: 'SN0002', currentLocation: null, currentLocationType: 'BRANSTON' }),
      ])
      const agent = await startExcessCombine()

      await agent
        .get('/prisoner/A1234BC/combine/where-stored')
        .expect(200)
        .expect(res => {
          expect(storageChoiceValues(res.text)).toEqual(['branston', 'new'])
          expect(res.text).toContain('A location in this prison')
        })
    })

    it('combines off-site at Branston', async () => {
      const agent = await startExcessCombine()

      await agent
        .post('/prisoner/A1234BC/combine/where-stored')
        .type('form')
        .send({ storageChoice: 'branston' })
        .expect(302)
        .expect('location', '/prisoner/A1234BC/combine/check')
      await agent
        .get('/prisoner/A1234BC/combine/check')
        .expect(200)
        .expect(res => {
          expect(res.text).toContain('Branston (offsite)')
          expect(res.text).toMatch(/<a href="\/prisoner\/A1234BC\/combine\/where-stored" class="govuk-back-link">/)
        })
      await agent.post('/prisoner/A1234BC/combine/confirm').type('form').send({}).expect(302)

      expect(prisonerPropertyService.combineContainers).toHaveBeenCalledWith(
        {
          sourceContainerIds: ['c1', 'c2'],
          containerType: 'EXCESS',
          sealNumber: 'NEW9',
          internalLocationId: undefined,
          locationType: 'BRANSTON',
        },
        user.username,
      )
    })

    it("combines into a source's prison location without the location search", async () => {
      const agent = await startExcessCombine()

      await agent
        .post('/prisoner/A1234BC/combine/where-stored')
        .type('form')
        .send({ storageChoice: 'loc-230' })
        .expect(302)
        .expect('location', '/prisoner/A1234BC/combine/check')
      await agent
        .get('/prisoner/A1234BC/combine/check')
        .expect(200)
        .expect(res => expect(res.text).toContain('Shelf 230'))
      await agent.post('/prisoner/A1234BC/combine/confirm').type('form').send({}).expect(302)

      expect(prisonerPropertyService.combineContainers).toHaveBeenCalledWith(
        {
          sourceContainerIds: ['c1', 'c2'],
          containerType: 'EXCESS',
          sealNumber: 'NEW9',
          internalLocationId: 'loc-230',
          locationType: 'INTERNAL',
        },
        user.username,
      )
    })

    it('goes on to choose a new prison location, with the back link returning to where it is stored', async () => {
      prisonerPropertyService.getBoxLocations.mockResolvedValue(boxPage([box({ id: 'loc-999', name: 'Store room' })]))
      const agent = await startExcessCombine()

      await agent
        .post('/prisoner/A1234BC/combine/where-stored')
        .type('form')
        .send({ storageChoice: 'new' })
        .expect(302)
        .expect('location', '/prisoner/A1234BC/combine/location')
      await agent
        .get('/prisoner/A1234BC/combine/location')
        .expect(200)
        .expect(res =>
          expect(res.text).toMatch(/<a href="\/prisoner\/A1234BC\/combine\/where-stored" class="govuk-back-link">/),
        )
      await agent
        .post('/prisoner/A1234BC/combine/location')
        .type('form')
        .send({ internalLocationId: 'loc-999', locationName: 'Store room' })
        .expect('location', '/prisoner/A1234BC/combine/check')
      await agent.post('/prisoner/A1234BC/combine/confirm').type('form').send({}).expect(302)

      expect(prisonerPropertyService.combineContainers).toHaveBeenCalledWith(
        expect.objectContaining({ containerType: 'EXCESS', internalLocationId: 'loc-999', locationType: 'INTERNAL' }),
        user.username,
      )
    })

    it('asks again when nothing, or a location that is not a source, is chosen', async () => {
      const agent = await startExcessCombine()

      await agent
        .post('/prisoner/A1234BC/combine/where-stored')
        .type('form')
        .send({})
        .expect(302)
        .expect('location', '/prisoner/A1234BC/combine/where-stored')
      await agent
        .post('/prisoner/A1234BC/combine/where-stored')
        .type('form')
        .send({ storageChoice: 'loc-elsewhere' })
        .expect(302)
        .expect('location', '/prisoner/A1234BC/combine/where-stored')
      expect(flashProvider).toHaveBeenCalledTimes(2)
      expect(flashProvider).toHaveBeenNthCalledWith(2, 'error', 'Select where this property is stored')
      expect(prisonerPropertyService.combineContainers).not.toHaveBeenCalled()
    })

    it('keeps the storage choice when the details are edited, and resets it when the type changes', async () => {
      const agent = await startExcessCombine()
      await agent.post('/prisoner/A1234BC/combine/where-stored').type('form').send({ storageChoice: 'loc-230' })

      // Still excess: the earlier choice is preselected.
      await agent
        .post('/prisoner/A1234BC/combine/details')
        .type('form')
        .send({ sealNumber: 'NEW9', containerType: 'EXCESS' })
        .expect('location', '/prisoner/A1234BC/combine/where-stored')
      await agent
        .get('/prisoner/A1234BC/combine/where-stored')
        .expect(res => expect(checkedStorageChoice(res.text)).toBe('loc-230'))

      // Changed to standard and back to excess: nothing is preselected.
      await agent
        .post('/prisoner/A1234BC/combine/details')
        .type('form')
        .send({ sealNumber: 'NEW9', containerType: 'STANDARD', locationChoice: 'new' })
      await agent
        .post('/prisoner/A1234BC/combine/details')
        .type('form')
        .send({ sealNumber: 'NEW9', containerType: 'EXCESS' })
      await agent
        .get('/prisoner/A1234BC/combine/where-stored')
        .expect(res => expect(checkedStorageChoice(res.text)).toBeUndefined())
    })

    it('sends a non-excess container back to the details page', async () => {
      const agent = request.agent(manageApp())
      await agent
        .post('/prisoner/A1234BC/combine')
        .type('form')
        .send({ containerIds: ['c1', 'c2'] })
      await agent
        .post('/prisoner/A1234BC/combine/details')
        .type('form')
        .send({ sealNumber: 'NEW9', containerType: 'STANDARD', locationChoice: 'loc-230' })

      await agent
        .get('/prisoner/A1234BC/combine/where-stored')
        .expect(302)
        .expect('location', '/prisoner/A1234BC/combine/details')
      await agent
        .post('/prisoner/A1234BC/combine/where-stored')
        .type('form')
        .send({ storageChoice: 'branston' })
        .expect(302)
        .expect('location', '/prisoner/A1234BC/combine/details')
    })
  })

  it('redirects back to details with an error when the new seal number is already in use (409)', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue(twoContainers())
    prisonerPropertyService.combineContainers.mockRejectedValue({ responseStatus: 409 })

    const agent = request.agent(manageApp())
    await agent
      .post('/prisoner/A1234BC/combine')
      .type('form')
      .send({ containerIds: ['c1', 'c2'] })
    await agent
      .post('/prisoner/A1234BC/combine/details')
      .type('form')
      .send({ sealNumber: 'NEW9', containerType: 'EXCESS' })

    await agent
      .post('/prisoner/A1234BC/combine/confirm')
      .type('form')
      .send({})
      .expect(302)
      .expect('location', '/prisoner/A1234BC/combine/details')

    expect(flashProvider).toHaveBeenCalledWith('error', expect.stringContaining('seal number'))
  })
})

describe('Change container journey', () => {
  it('renders a Change link on the person view for a user with the manage role', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])

    return request(manageApp())
      .get('/prisoner/A1234BC')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('/prisoner/A1234BC/change-container/c1?from=person')
      })
  })

  it('forbids the journey for a user without the manage role', async () => {
    withActiveCaseload()

    return request(app)
      .get('/prisoner/A1234BC/change-container/c1')
      .expect(403)
      .expect(() => {
        expect(userService.getActiveCaseload).not.toHaveBeenCalled()
      })
  })

  it('404s when the container is held at another establishment (MAPB-860)', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({ prisonId: 'LEI' })])

    return request(manageApp()).get('/prisoner/A1234BC/change-container/c1').expect(404)
  })

  it('renders the change form prefilled with the current details', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ currentSealNumber: 'SN0001', containerType: 'VALUABLES' }),
    ])

    return request(manageApp())
      .get('/prisoner/A1234BC/change-container/c1')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Manage property container SN0001')
        expect(res.text).toContain('value="SN0001"')
        expect(res.text).toContain('Remove container')
        expect(res.text).toContain('/prisoner/A1234BC/remove-container/c1?from=person')
      })
  })

  it('leaves the seal field empty and drops it from the heading for a placeholder seal (MAPB-855)', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ currentSealNumber: 'MISSING-1234567' }),
    ])

    return request(manageApp())
      .get('/prisoner/A1234BC/change-container/c1')
      .expect(200)
      .expect(res => {
        // The NOMIS placeholder is never shown, and never prefilled - the required-field validation then
        // makes the user enter the seal the placeholder was standing in for.
        expect(res.text).not.toContain('MISSING-1234567')
        expect(res.text).toContain('Manage property container<')
        expect(res.text).toContain('value=""')
      })
  })

  it('explains a review and shows the seal without letting it be changed (MAPB-849)', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ currentSealNumber: 'SN0001', currentStatus: 'REVIEW_REQUIRED', proposedDisposalDate: '2020-01-01' }),
    ])

    return request(manageApp())
      .get('/prisoner/A1234BC/change-container/c1')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Property requires review')
        expect(res.text).toContain('data-qa="review-warning"')
        expect(res.text).toContain("recorded before the prisoner's previous release")
        expect(res.text).toContain(
          'href="/prisoner/A1234BC/remove-container/c1?from=person">remove this container record',
        )
        expect(res.text).toContain('data-qa="seal-number-fixed"')
        expect(res.text).not.toContain('name="sealNumber"')
        // Review outranks disposal, so only the review instruction is given.
        expect(res.text).not.toContain('data-qa="disposal-banner"')
      })
  })

  it('confirms the location of property under review, keeping its seal whatever is posted (MAPB-849)', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ currentSealNumber: 'MISSING-1234567', currentStatus: 'REVIEW_REQUIRED' }),
    ])
    prisonerPropertyService.updateContainer.mockResolvedValue(container({}))

    const agent = request.agent(manageApp())
    await agent.get('/prisoner/A1234BC/change-container/c1')
    await agent
      .post('/prisoner/A1234BC/change-container/c1')
      .type('form')
      .send({ sealNumber: 'TAMPERED', containerType: 'STANDARD', locationChoice: 'current' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/change-container/c1/check')

    await agent
      .get('/prisoner/A1234BC/change-container/c1/check')
      .expect(200)
      .expect(res => {
        expect(res.text).not.toContain('MISSING-1234567')
        expect(res.text).toContain('Not entered')
      })

    await agent.post('/prisoner/A1234BC/change-container/c1/confirm').type('form').send({}).expect(302)

    expect(prisonerPropertyService.updateContainer).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ sealNumber: 'MISSING-1234567', containerType: 'STANDARD' }),
      user.username,
    )
  })

  it('re-renders the change form with an error when the seal number is missing', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])

    const agent = request.agent(manageApp())
    await agent.get('/prisoner/A1234BC/change-container/c1')
    return agent
      .post('/prisoner/A1234BC/change-container/c1')
      .type('form')
      .send({ containerType: 'STANDARD', locationChoice: 'current' })
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('There is a problem')
      })
  })

  it('re-renders the change form with an error when the seal number is longer than NOMIS allows (MAPB-1054)', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])

    const agent = request.agent(manageApp())
    await agent.get('/prisoner/A1234BC/change-container/c1')
    return agent
      .post('/prisoner/A1234BC/change-container/c1')
      .type('form')
      .send({ sealNumber: 'A'.repeat(21), containerType: 'STANDARD', locationChoice: 'current' })
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('There is a problem')
        expect(res.text).toContain('Seal number must be 20 characters or less')
      })
  })

  it('does not block property under review on a long seal number staff cannot change (MAPB-1054)', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ currentSealNumber: 'A'.repeat(21), currentStatus: 'REVIEW_REQUIRED' }),
    ])

    const agent = request.agent(manageApp())
    await agent.get('/prisoner/A1234BC/change-container/c1')
    return agent
      .post('/prisoner/A1234BC/change-container/c1')
      .type('form')
      .send({ containerType: 'STANDARD', locationChoice: 'current' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/change-container/c1/check')
  })

  it('keeps the current location and updates the container', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.updateContainer.mockResolvedValue(container({}))

    const agent = request.agent(manageApp())
    await agent.get('/prisoner/A1234BC/change-container/c1')
    await agent
      .post('/prisoner/A1234BC/change-container/c1')
      .type('form')
      .send({ sealNumber: 'SN0001', containerType: 'VALUABLES', locationChoice: 'current' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/change-container/c1/check')

    await agent
      .get('/prisoner/A1234BC/change-container/c1/check')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Check your answers')
        expect(res.text).toContain('Valuables')
      })

    await agent
      .post('/prisoner/A1234BC/change-container/c1/confirm')
      .type('form')
      .send({})
      .expect(302)
      .expect('location', '/prisoner/A1234BC')

    expect(prisonerPropertyService.updateContainer).toHaveBeenCalledWith(
      'c1',
      {
        containerType: 'VALUABLES',
        sealNumber: 'SN0001',
        internalLocationId: undefined,
        proposedDisposalDate: undefined,
      },
      user.username,
    )
    expect(flashProvider).toHaveBeenCalledWith('success', 'Property container updated')
    expect(auditService.logAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'EDIT_PROPERTY_CONTAINER',
        subjectId: 'A1234BC',
        details: { containerId: 'c1' },
      }),
      { throwOnError: false, logOnError: true },
    )
  })

  it('walks the new-location path and updates the container with the chosen box', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.getBoxLocations.mockResolvedValue(boxPage([box({ id: 'box1', name: 'Reception Store' })]))
    prisonerPropertyService.updateContainer.mockResolvedValue(container({}))

    const agent = request.agent(manageApp())
    await agent.get('/prisoner/A1234BC/change-container/c1')
    await agent
      .post('/prisoner/A1234BC/change-container/c1')
      .type('form')
      .send({ sealNumber: 'SN0001', containerType: 'STANDARD', locationChoice: 'new' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/change-container/c1/location')

    await agent
      .post('/prisoner/A1234BC/change-container/c1/location')
      .type('form')
      .send({ internalLocationId: 'box1', locationName: 'Reception Store' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/change-container/c1/check')

    await agent.post('/prisoner/A1234BC/change-container/c1/confirm').type('form').send({}).expect(302)

    expect(prisonerPropertyService.updateContainer).toHaveBeenCalledWith(
      'c1',
      { containerType: 'STANDARD', sealNumber: 'SN0001', internalLocationId: 'box1', proposedDisposalDate: undefined },
      user.username,
    )
  })

  it('lets excess property be stored off-site at Branston via the where-stored step', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.updateContainer.mockResolvedValue(container({}))

    const agent = request.agent(manageApp())
    await agent.get('/prisoner/A1234BC/change-container/c1')
    // Excess routes to the where-stored choice rather than the current/new location radio.
    await agent
      .post('/prisoner/A1234BC/change-container/c1')
      .type('form')
      .send({ sealNumber: 'SN0001', containerType: 'EXCESS', locationChoice: 'new' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/change-container/c1/where-stored')

    await agent
      .post('/prisoner/A1234BC/change-container/c1/where-stored')
      .type('form')
      .send({ storageChoice: 'branston' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/change-container/c1/check')

    await agent
      .get('/prisoner/A1234BC/change-container/c1/check')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Branston (offsite)')
      })

    await agent.post('/prisoner/A1234BC/change-container/c1/confirm').type('form').send({}).expect(302)

    expect(prisonerPropertyService.updateContainer).toHaveBeenCalledWith(
      'c1',
      {
        containerType: 'EXCESS',
        sealNumber: 'SN0001',
        internalLocationId: undefined,
        locationType: 'BRANSTON',
        proposedDisposalDate: undefined,
      },
      user.username,
    )
    expect(prisonerPropertyService.getBoxLocations).not.toHaveBeenCalled()
  })

  it('lets excess property be stored in a prison location via the where-stored step', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.getBoxLocations.mockResolvedValue(boxPage([box({ id: 'box1', name: 'Reception Store' })]))
    prisonerPropertyService.updateContainer.mockResolvedValue(container({}))

    const agent = request.agent(manageApp())
    await agent.get('/prisoner/A1234BC/change-container/c1')
    await agent
      .post('/prisoner/A1234BC/change-container/c1')
      .type('form')
      .send({ sealNumber: 'SN0001', containerType: 'EXCESS' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/change-container/c1/where-stored')

    await agent
      .post('/prisoner/A1234BC/change-container/c1/where-stored')
      .type('form')
      .send({ storageChoice: 'internal' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/change-container/c1/location')

    await agent
      .post('/prisoner/A1234BC/change-container/c1/location')
      .type('form')
      .send({ internalLocationId: 'box1', locationName: 'Reception Store' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/change-container/c1/check')

    await agent.post('/prisoner/A1234BC/change-container/c1/confirm').type('form').send({}).expect(302)

    expect(prisonerPropertyService.updateContainer).toHaveBeenCalledWith(
      'c1',
      {
        containerType: 'EXCESS',
        sealNumber: 'SN0001',
        internalLocationId: 'box1',
        locationType: undefined,
        proposedDisposalDate: undefined,
      },
      user.username,
    )
  })

  it('pre-fills the where-stored choice for an excess container already held at Branston', async () => {
    withActiveCaseload()
    const branstonExcess = container({
      containerType: 'EXCESS',
      currentLocationType: 'BRANSTON',
      locationDescription: null,
    })
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([branstonExcess])
    prisonerPropertyService.updateContainer.mockResolvedValue(branstonExcess)

    const agent = request.agent(manageApp())
    await agent.get('/prisoner/A1234BC/change-container/c1') // initialises the journey from the container
    // The where-stored radios are pre-selected with the current choice (Branston).
    await agent
      .get('/prisoner/A1234BC/change-container/c1/where-stored')
      .expect(200)
      .expect(res => {
        expect(res.text).toMatch(/value="branston"[^>]*checked/)
      })

    // A seal-only change keeps it at Branston without picking a location.
    await agent
      .post('/prisoner/A1234BC/change-container/c1')
      .type('form')
      .send({ sealNumber: 'SN0002', containerType: 'EXCESS' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/change-container/c1/where-stored')

    await agent
      .post('/prisoner/A1234BC/change-container/c1/where-stored')
      .type('form')
      .send({ storageChoice: 'branston' })
      .expect(302)
      .expect('location', '/prisoner/A1234BC/change-container/c1/check')

    await agent.post('/prisoner/A1234BC/change-container/c1/confirm').type('form').send({}).expect(302)

    expect(prisonerPropertyService.updateContainer).toHaveBeenCalledWith(
      'c1',
      {
        containerType: 'EXCESS',
        sealNumber: 'SN0002',
        internalLocationId: undefined,
        locationType: 'BRANSTON',
        proposedDisposalDate: undefined,
      },
      user.username,
    )
    expect(prisonerPropertyService.getBoxLocations).not.toHaveBeenCalled()
  })

  it('redirects back to the change form with an error when the seal number is already in use (409)', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([container({})])
    prisonerPropertyService.updateContainer.mockRejectedValue({ responseStatus: 409 })

    const agent = request.agent(manageApp())
    await agent.get('/prisoner/A1234BC/change-container/c1')
    await agent
      .post('/prisoner/A1234BC/change-container/c1')
      .type('form')
      .send({ sealNumber: 'SN0001', containerType: 'STANDARD', locationChoice: 'current' })

    await agent
      .post('/prisoner/A1234BC/change-container/c1/confirm')
      .type('form')
      .send({})
      .expect(302)
      .expect('location', '/prisoner/A1234BC/change-container/c1')

    expect(flashProvider).toHaveBeenCalledWith('error', expect.stringContaining('seal number'))
  })

  it('shows an overdue disposal warning when the disposal date has passed', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ proposedDisposalDate: '2020-01-01' }),
    ])

    return request(manageApp())
      .get('/prisoner/A1234BC/change-container/c1')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('is overdue')
      })
  })

  it('shows a due-for-disposal info banner when the disposal date is in the future', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyForPrisoner.mockResolvedValue([
      container({ proposedDisposalDate: '2999-01-01' }),
    ])

    return request(manageApp())
      .get('/prisoner/A1234BC/change-container/c1')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('due for disposal on')
      })
  })
})

const adminUser = { ...user, userRoles: ['PRISONERPROP__ADMIN'] }
const adminApp = () =>
  appWithAllRoutes({
    services: { auditService, prisonerPropertyService, prisonerService, userService, activeAgenciesService },
    userSupplier: () => adminUser,
  })

describe('Admin - manage enabled prisons', () => {
  const agencies = [
    { agencyId: 'LEI', name: 'Leeds (HMP)', active: false },
    { agencyId: 'MDI', name: 'Moorland (HMP & YOI)', active: true },
  ]

  it('lists all prisons with their on/off state for an admin', async () => {
    prisonerPropertyService.getAllAgencies.mockResolvedValue(agencies)

    return request(adminApp())
      .get('/admin/prisons')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Manage enabled prisons')
        expect(res.text).toContain('Property is switched on for 1 of 2 prisons.')
        expect(res.text).toContain('Leeds (HMP)')
        expect(res.text).toContain('Moorland (HMP &amp; YOI)')
        expect(res.text).toContain('Turn on') // LEI is off
        expect(res.text).toContain('Turn off') // MDI is on
      })
  })

  it('filters the list by search term', async () => {
    prisonerPropertyService.getAllAgencies.mockResolvedValue(agencies)

    return request(adminApp())
      .get('/admin/prisons?q=leeds')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Leeds (HMP)')
        expect(res.text).not.toContain('Moorland (HMP &amp; YOI)')
      })
  })

  it('forbids the admin console for a user without the admin role', async () => {
    return request(app)
      .get('/admin/prisons')
      .expect(403)
      .expect(() => {
        expect(prisonerPropertyService.getAllAgencies).not.toHaveBeenCalled()
      })
  })

  it('toggles a prison and redirects back with a success message', async () => {
    prisonerPropertyService.setAgencyActive.mockResolvedValue({
      agencyId: 'MDI',
      name: 'Moorland (HMP & YOI)',
      active: false,
    })

    return request(adminApp())
      .post('/admin/prisons/MDI')
      .send({ active: 'false', name: 'Moorland (HMP & YOI)', q: 'moor' })
      .expect(302)
      .expect('location', '/admin/prisons?q=moor')
      .expect(() => {
        expect(prisonerPropertyService.setAgencyActive).toHaveBeenCalledWith('MDI', false, 'user1')
        expect(auditService.logAuditEvent).toHaveBeenCalledWith(
          {
            action: 'EDIT_PRISON_ACTIVE_STATE',
            who: 'user1',
            correlationId: expect.any(String),
            subjectType: 'NOT_APPLICABLE',
            details: { agencyId: 'MDI', active: false },
          },
          { throwOnError: false, logOnError: true },
        )
        expect(prisonerPropertyService.setAgencyActive.mock.invocationCallOrder[0]).toBeLessThan(
          auditService.logAuditEvent.mock.invocationCallOrder[0],
        )
        expect(flashProvider).toHaveBeenCalledWith('success', 'Property is now switched off for Moorland (HMP & YOI).')
      })
  })

  it('forbids toggling for a user without the admin role', async () => {
    return request(app)
      .post('/admin/prisons/MDI')
      .send({ active: 'true' })
      .expect(403)
      .expect(() => {
        expect(prisonerPropertyService.setAgencyActive).not.toHaveBeenCalled()
      })
  })

  it('does not audit a failed prison toggle', async () => {
    prisonerPropertyService.setAgencyActive.mockRejectedValue({ responseStatus: 500 })

    await request(adminApp()).post('/admin/prisons/MDI').send({ active: 'true' }).expect(500)

    expect(auditService.logAuditEvent).not.toHaveBeenCalled()
  })

  it('shows each prison NOMIS property-screen state with the moves it can make', async () => {
    prisonerPropertyService.getAllAgencies.mockResolvedValue(agencies)
    prisonerService.getNomisScreenStates.mockResolvedValue(
      new Map([
        ['MDI', 'BLOCKED'],
        ['LEI', 'WARNING'],
      ]),
    )

    return request(adminApp())
      .get('/admin/prisons')
      .expect(200)
      .expect(res => {
        // MDI is blocked → offers warning + clear, not block
        expect(res.text).toContain('data-qa="nomis-status-MDI"')
        expect(res.text).toContain('data-qa="nomis-clear-MDI"')
        expect(res.text).not.toContain('data-qa="nomis-block-MDI"')
        // LEI shows a warning → offers block + clear
        expect(res.text).toContain('data-qa="nomis-block-LEI"')
        expect(res.text).toContain('data-qa="nomis-clear-LEI"')
      })
  })

  it('degrades to an unavailable notice when the NOMIS screen cannot be read', async () => {
    prisonerPropertyService.getAllAgencies.mockResolvedValue(agencies)
    prisonerService.getNomisScreenStates.mockResolvedValue(null)

    return request(adminApp())
      .get('/admin/prisons')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('data-qa="nomis-unavailable"')
        expect(res.text).toContain('OIDMPCON and OIUPROPE')
        expect(res.text).toContain('Unknown')
        // no NOMIS action buttons when unavailable
        expect(res.text).not.toContain('data-qa="nomis-block-MDI"')
      })
  })

  it('sets a prison NOMIS screen state and redirects back with a success message', async () => {
    prisonerService.setNomisScreenState.mockResolvedValue(undefined)

    return request(adminApp())
      .post('/admin/prisons/MDI/nomis-screen')
      .send({ state: 'BLOCKED', name: 'Moorland (HMP & YOI)', q: 'moor' })
      .expect(302)
      .expect('location', '/admin/prisons?q=moor')
      .expect(() => {
        expect(prisonerService.setNomisScreenState).toHaveBeenCalledWith('MDI', 'BLOCKED', 'user1')
        expect(auditService.logAuditEvent).toHaveBeenCalledWith(
          {
            action: 'EDIT_PRISON_NOMIS_SCREEN',
            who: 'user1',
            correlationId: expect.any(String),
            subjectType: 'NOT_APPLICABLE',
            details: { agencyId: 'MDI', state: 'BLOCKED' },
          },
          { throwOnError: false, logOnError: true },
        )
        expect(prisonerService.setNomisScreenState.mock.invocationCallOrder[0]).toBeLessThan(
          auditService.logAuditEvent.mock.invocationCallOrder[0],
        )
        expect(flashProvider).toHaveBeenCalledWith(
          'success',
          'NOMIS property access is now blocked for Moorland (HMP & YOI).',
        )
      })
  })

  it('rejects an invalid NOMIS screen state with an error and no API call', async () => {
    return request(adminApp())
      .post('/admin/prisons/MDI/nomis-screen')
      .send({ state: 'NONSENSE', name: 'Moorland (HMP & YOI)' })
      .expect(302)
      .expect(() => {
        expect(prisonerService.setNomisScreenState).not.toHaveBeenCalled()
        expect(auditService.logAuditEvent).not.toHaveBeenCalled()
        expect(flashProvider).toHaveBeenCalledWith('error', 'Select a valid NOMIS property screen state.')
      })
  })

  it('shows a helpful error when the NOMIS splash screen is not set up', async () => {
    prisonerService.setNomisScreenState.mockRejectedValue(new NomisScreenNotSetUpError('OIUPROPE'))

    return request(adminApp())
      .post('/admin/prisons/MDI/nomis-screen')
      .send({ state: 'WARNING', name: 'Moorland (HMP & YOI)' })
      .expect(302)
      .expect(() => {
        expect(auditService.logAuditEvent).not.toHaveBeenCalled()
        expect(flashProvider).toHaveBeenCalledWith(
          'error',
          'The NOMIS OIUPROPE splash screen has not been set up yet. Create it before changing prison access.',
        )
      })
  })

  it('forbids the NOMIS screen control for a user without the admin role', async () => {
    return request(app)
      .post('/admin/prisons/MDI/nomis-screen')
      .send({ state: 'BLOCKED' })
      .expect(403)
      .expect(() => {
        expect(prisonerService.setNomisScreenState).not.toHaveBeenCalled()
      })
  })

  it('shows the manage-prisons link on the establishment list for an admin', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPrisonProperty.mockResolvedValue(emptyPage)

    return request(adminApp())
      .get('/')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('/admin/prisons')
        expect(res.text).toContain('Manage enabled prisons')
      })
  })

  it('hides the manage-prisons link from a non-admin', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPrisonProperty.mockResolvedValue(emptyPage)

    return request(app)
      .get('/')
      .expect(200)
      .expect(res => {
        expect(res.text).not.toContain('/admin/prisons')
      })
  })
})

describe('Admin - clean up legacy property', () => {
  const agencies = [
    { agencyId: 'LEI', name: 'Leeds (HMP)', active: false },
    { agencyId: 'MDI', name: 'Moorland (HMP & YOI)', active: true },
  ]
  const preview = {
    prisonId: 'LEI',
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
      DISPOSAL_DATE_NOT_REACHED: { containers: 3, prisoners: 3 },
    },
    ageBands: [
      { label: '13 months to 2 years', fromMonths: 13, toMonths: 23, containers: 100 },
      { label: '2 to 5 years', fromMonths: 24, toMonths: 59, containers: 200 },
      { label: 'Over 5 years', fromMonths: 60, toMonths: null, containers: 208 },
    ],
  }
  const job = {
    id: 'job-1',
    prisonId: 'LEI',
    status: 'PENDING' as const,
    cutoffDate: '2025-09-02',
    requestedBy: 'user1',
    requestedAt: '2026-10-02T10:00:00',
    startTime: null as string | null,
    endTime: null as string | null,
    totalRecords: 508,
    processedRecords: 0,
    removedRecords: 0,
    returnedRecords: 0,
    transferredRecords: 0,
    skippedRecords: 0,
    failedRecords: 0,
  }

  beforeEach(() => {
    prisonerPropertyService.getAllAgencies.mockResolvedValue(agencies)
    prisonerPropertyService.getLegacyCleanupJobs.mockResolvedValue([])
    prisonerPropertyService.previewLegacyCleanup.mockResolvedValue(preview)
  })

  it('links to the clean-up from every row of the admin console', async () => {
    return request(adminApp())
      .get('/admin/prisons')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('href="/admin/prisons/LEI/cleanup"')
        expect(res.text).toContain('href="/admin/prisons/MDI/cleanup"')
      })
  })

  it('shows the preview under the 13-month rule, with no window to choose', async () => {
    return request(adminApp())
      .get('/admin/prisons/LEI/cleanup')
      .expect(200)
      .expect(res => {
        expect(prisonerPropertyService.previewLegacyCleanup).toHaveBeenCalledWith('LEI', 'user1')
        expect(res.text).toContain('Leeds (HMP)')
        expect(res.text).toContain('Property is kept for 13 months after a person leaves')
        expect(res.text).toContain('Counting people who left on or before 2 September 2025')
        expect(res.text).toContain('Will be marked as removed')
        expect(res.text).toContain('508 containers</span> for 250 people')
        expect(res.text).toContain('508 containers will be marked as removed')
        expect(res.text).not.toContain('olderThanDays')
        expect(res.text).not.toContain('Will be marked as returned')
        expect(res.text).toContain('data-qa="run-cleanup"')
      })
  })

  it('breaks down why the people left, what is left alone, and how long ago', async () => {
    return request(adminApp())
      .get('/admin/prisons/LEI/cleanup')
      .expect(200)
      .expect(res => {
        const reasons = res.text.slice(res.text.indexOf('data-qa="removal-reasons"'))
        expect(reasons.indexOf('Released')).toBeLessThan(reasons.indexOf('Died in custody'))
        expect(reasons.indexOf('Died in custody')).toBeLessThan(reasons.indexOf('Escaped or absconded'))
        expect(reasons.indexOf('Escaped or absconded')).toBeLessThan(reasons.indexOf('Now at another prison'))
        expect(res.text).toContain('The person is at this prison')
        expect(res.text).toContain('The person left less than 13 months ago')
        expect(res.text).toContain('Confiscated property')
        expect(res.text).toContain('The disposal date has not been reached')
        expect(res.text).toContain('13 months to 2 years')
        expect(res.text).toContain('Over 5 years')
      })
  })

  it('ignores a window left on an old link', async () => {
    return request(adminApp())
      .get('/admin/prisons/LEI/cleanup?olderThanDays=0')
      .expect(200)
      .expect(() => {
        expect(prisonerPropertyService.previewLegacyCleanup).toHaveBeenCalledWith('LEI', 'user1')
      })
  })

  it('hides the run button while a clean-up is in flight', async () => {
    prisonerPropertyService.getLegacyCleanupJobs.mockResolvedValue([{ ...job, status: 'STARTED' }])

    return request(adminApp())
      .get('/admin/prisons/LEI/cleanup')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('A clean-up is already running for this prison')
        expect(res.text).toContain('/admin/prisons/LEI/cleanup/jobs/job-1')
        expect(res.text).not.toContain('data-qa="run-cleanup"')
      })
  })

  it('says so when there is nothing to clean up', async () => {
    prisonerPropertyService.previewLegacyCleanup.mockResolvedValue({
      ...preview,
      toRemove: { containers: 0, prisoners: 0 },
      toRemoveByReason: {},
    })

    return request(adminApp())
      .get('/admin/prisons/LEI/cleanup')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain(
          'There is nothing to clean up. Nobody whose property is held here left more than 13 months ago.',
        )
        expect(res.text).not.toContain('data-qa="removal-reasons"')
        expect(res.text).not.toContain('data-qa="run-cleanup"')
      })
  })

  it('starts the clean-up and sends the admin to the job page', async () => {
    prisonerPropertyService.startLegacyCleanup.mockResolvedValue(job)

    return request(adminApp())
      .post('/admin/prisons/LEI/cleanup')
      .send({ name: 'Leeds (HMP)' })
      .expect(302)
      .expect('location', '/admin/prisons/LEI/cleanup/jobs/job-1')
      .expect(() => {
        expect(prisonerPropertyService.startLegacyCleanup).toHaveBeenCalledWith('LEI', 'user1')
        expect(flashProvider).toHaveBeenCalledWith(
          'success',
          'Clean-up started for Leeds (HMP): 508 containers queued.',
        )
      })
  })

  it('goes back to the preview with the reason when a clean-up is already running', async () => {
    prisonerPropertyService.startLegacyCleanup.mockRejectedValue(
      Object.assign(new Error('conflict'), { responseStatus: 409 }),
    )

    return request(adminApp())
      .post('/admin/prisons/LEI/cleanup')
      .send({ name: 'Leeds (HMP)' })
      .expect(302)
      .expect('location', '/admin/prisons/LEI/cleanup')
      .expect(() => {
        expect(flashProvider).toHaveBeenCalledWith(
          'error',
          'A clean-up is already running for this prison. Wait for it to finish before starting another.',
        )
      })
  })

  it('shows a running job with its progress and reloads itself', async () => {
    prisonerPropertyService.getLegacyCleanupJob.mockResolvedValue({
      ...job,
      status: 'STARTED',
      startTime: '2026-09-11T10:00:05',
      processedRecords: 127,
      removedRecords: 125,
      skippedRecords: 2,
      items: [],
    })

    return request(adminApp())
      .get('/admin/prisons/LEI/cleanup/jobs/job-1')
      .expect(200)
      .expect(res => {
        expect(prisonerPropertyService.getLegacyCleanupJob).toHaveBeenCalledWith('job-1', 'user1')
        expect(res.text).toContain('In progress')
        expect(res.text).toContain('127 of 508 containers (25%)')
        expect(res.text).toContain('This page updates automatically')
        expect(res.text).toContain('Marked as removed')
        expect(res.text).toContain('2 September 2025')
        // Returned and transferred only ever appear for jobs run before the 13-month rule.
        expect(res.text).not.toContain('Marked as returned')
        expect(res.text).toContain('window.location.reload()')
        expect(res.text).not.toContain('http-equiv="refresh"')
      })
  })

  it('shows a finished job with the containers that were not closed, and stops reloading', async () => {
    prisonerPropertyService.getLegacyCleanupJob.mockResolvedValue({
      ...job,
      status: 'FINISHED',
      startTime: '2026-09-11T10:00:05',
      endTime: '2026-09-11T10:04:40',
      processedRecords: 508,
      removedRecords: 506,
      skippedRecords: 1,
      failedRecords: 1,
      items: [
        {
          containerId: 'c1',
          prisonerNumber: 'A1234AA',
          action: 'REMOVE',
          plannedEventDate: '2024-06-01',
          plannedToPrisonId: null,
          status: 'SKIPPED',
          message: 'no longer eligible: OWNER_HERE',
          processedAt: '2026-10-02T10:01:00',
        },
        {
          containerId: 'c2',
          prisonerNumber: 'B2345BB',
          action: 'REMOVE',
          plannedEventDate: '2024-06-01',
          plannedToPrisonId: 'MDI',
          status: 'FAILED',
          message: 'boom',
          processedAt: '2026-10-02T10:01:00',
        },
        {
          containerId: 'c3',
          prisonerNumber: 'C3456CC',
          action: 'REMOVE',
          plannedEventDate: '2024-06-01',
          plannedToPrisonId: null,
          status: 'PROCESSED',
          message: null,
          processedAt: '2026-09-11T10:01:00',
        },
      ],
    })

    return request(adminApp())
      .get('/admin/prisons/LEI/cleanup/jobs/job-1')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Finished')
        expect(res.text).toContain('508 of 508 containers (100%)')
        expect(res.text).toContain('A1234AA')
        expect(res.text).toContain('>Remove<')
        expect(res.text).toContain('boom')
        expect(res.text).not.toContain('C3456CC')
        expect(res.text).not.toContain('window.location.reload()')
      })
  })

  it('still shows a job run before the 13-month rule as it was', async () => {
    prisonerPropertyService.getLegacyCleanupJob.mockResolvedValue({
      ...job,
      status: 'FINISHED',
      olderThanDays: 28,
      cutoffDate: '2026-08-14',
      processedRecords: 508,
      returnedRecords: 412,
      transferredRecords: 96,
      items: [
        {
          containerId: 'c1',
          prisonerNumber: 'A1234AA',
          action: 'TRANSFER',
          plannedEventDate: '2026-06-01',
          plannedToPrisonId: 'MDI',
          status: 'SKIPPED',
          message: 'no longer eligible: OWNER_HERE',
          processedAt: '2026-09-11T10:01:00',
        },
      ],
    })

    return request(adminApp())
      .get('/admin/prisons/LEI/cleanup/jobs/job-1')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Marked as returned')
        expect(res.text).toContain('412')
        expect(res.text).toContain('a 28-day window, before the 13-month rule')
        expect(res.text).toContain('Transfer to MDI')
      })
  })

  it('lists previous clean-ups by cut-off date and what they closed', async () => {
    prisonerPropertyService.getLegacyCleanupJobs.mockResolvedValue([
      { ...job, status: 'FINISHED', removedRecords: 500, skippedRecords: 8 },
      { ...job, id: 'job-0', status: 'FINISHED', olderThanDays: 28, returnedRecords: 300, transferredRecords: 50 },
    ])

    return request(adminApp())
      .get('/admin/prisons/LEI/cleanup')
      .expect(200)
      .expect(res => {
        const jobs = res.text.slice(res.text.indexOf('data-qa="jobs-table"'))
        expect(jobs).toContain('People who left on or before')
        expect(jobs).toContain('2 September 2025')
        expect(jobs).toContain('>500<')
        expect(jobs).toContain('>350<')
        // Skipped and failed are added, not joined as text ("80" for 8 skipped and none failed).
        expect(jobs).toContain('>8<')
        expect(jobs).not.toContain('>80<')
        expect(jobs).not.toContain('days')
      })
  })

  it('forbids the clean-up for a user without the admin role', async () => {
    await request(app).get('/admin/prisons/LEI/cleanup').expect(403)
    await request(app).post('/admin/prisons/LEI/cleanup').send({}).expect(403)
    await request(app).get('/admin/prisons/LEI/cleanup/jobs/job-1').expect(403)
    expect(prisonerPropertyService.previewLegacyCleanup).not.toHaveBeenCalled()
    expect(prisonerPropertyService.startLegacyCleanup).not.toHaveBeenCalled()
  })
})

const locationAdminUser = { ...user, userRoles: ['PRISONERPROP__LOCATION_ADMIN'] }
const locationAdminApp = () =>
  appWithAllRoutes({
    services: { auditService, prisonerPropertyService, prisonerService, userService, activeAgenciesService },
    userSupplier: () => locationAdminUser,
  })

describe('Admin - manage storage locations', () => {
  const locations = [
    {
      id: 'loc-1',
      prisonId: 'MDI',
      code: 'PROP1',
      name: 'Reception Store',
      locationType: 'BOX',
      capacity: 10,
      containersHeld: 3,
      availableSpaces: 7,
    },
  ]

  it('lists the property storage locations for the active caseload', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyLocations.mockResolvedValue(locations)

    return request(locationAdminApp())
      .get('/admin/locations')
      .expect(200)
      .expect(res => {
        expect(prisonerPropertyService.getPropertyLocations).toHaveBeenCalledWith('MDI', 'user1')
        expect(res.text).toContain('Manage storage locations')
        expect(res.text).toContain('Reception Store')
        expect(res.text).toContain('Add a storage location')
      })
  })

  it('forbids the screens for a user without the location-admin role', async () => {
    return request(app)
      .get('/admin/locations')
      .expect(403)
      .expect(() => {
        expect(prisonerPropertyService.getPropertyLocations).not.toHaveBeenCalled()
      })
  })

  it('rejects an add with a missing name or capacity', async () => {
    withActiveCaseload()

    return request(locationAdminApp())
      .post('/admin/locations/add')
      .send({ localName: '', capacity: '' })
      .expect(400)
      .expect(res => {
        expect(res.text).toContain('Enter a name for the storage location')
        expect(res.text).toContain('Enter how many containers this location can hold')
        expect(prisonerPropertyService.createPropertyLocation).not.toHaveBeenCalled()
      })
  })

  it('rejects a non-numeric capacity', async () => {
    withActiveCaseload()

    return request(locationAdminApp())
      .post('/admin/locations/add')
      .send({ localName: 'Reception Store', capacity: 'lots' })
      .expect(400)
      .expect(res => {
        expect(res.text).toContain('Capacity must be a whole number')
        expect(prisonerPropertyService.createPropertyLocation).not.toHaveBeenCalled()
      })
  })

  it('adds a storage location and redirects with a success message', async () => {
    withActiveCaseload()
    prisonerPropertyService.createPropertyLocation.mockResolvedValue(locations[0])

    return request(locationAdminApp())
      .post('/admin/locations/add')
      .send({ localName: 'Reception Store', capacity: '10' })
      .expect(302)
      .expect('location', '/admin/locations')
      .expect(() => {
        expect(prisonerPropertyService.createPropertyLocation).toHaveBeenCalledWith(
          'MDI',
          { localName: 'Reception Store', capacity: 10 },
          'user1',
        )
        expect(auditService.logAuditEvent).toHaveBeenCalledWith(
          {
            action: 'CREATE_PROPERTY_LOCATION',
            who: 'user1',
            correlationId: expect.any(String),
            subjectType: 'NOT_APPLICABLE',
            details: { prisonId: 'MDI', locationId: 'loc-1', name: 'Reception Store', capacity: 10 },
          },
          { throwOnError: false, logOnError: true },
        )
        expect(prisonerPropertyService.createPropertyLocation.mock.invocationCallOrder[0]).toBeLessThan(
          auditService.logAuditEvent.mock.invocationCallOrder[0],
        )
        expect(flashProvider).toHaveBeenCalledWith('success', expect.stringContaining('added'))
      })
  })

  it('re-renders the add form when the name already exists', async () => {
    withActiveCaseload()
    prisonerPropertyService.createPropertyLocation.mockRejectedValue({ responseStatus: 409 })

    return request(locationAdminApp())
      .post('/admin/locations/add')
      .send({ localName: 'Reception Store', capacity: '10' })
      .expect(400)
      .expect(res => {
        expect(res.text).toContain('A storage location with this name already exists')
        expect(auditService.logAuditEvent).not.toHaveBeenCalled()
      })
  })

  it('updates a storage location and redirects', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyLocations.mockResolvedValue(locations)
    prisonerPropertyService.updatePropertyLocation.mockResolvedValue({
      ...locations[0],
      name: 'New Store',
      capacity: 25,
    })

    return request(locationAdminApp())
      .post('/admin/locations/loc-1/edit')
      .send({ localName: 'New Store', capacity: '25' })
      .expect(302)
      .expect('location', '/admin/locations')
      .expect(() => {
        expect(prisonerPropertyService.updatePropertyLocation).toHaveBeenCalledWith(
          'loc-1',
          { localName: 'New Store', capacity: 25 },
          'user1',
        )
        expect(auditService.logAuditEvent).toHaveBeenCalledWith(
          {
            action: 'EDIT_PROPERTY_LOCATION',
            who: 'user1',
            correlationId: expect.any(String),
            subjectType: 'NOT_APPLICABLE',
            details: { prisonId: 'MDI', locationId: 'loc-1', name: 'New Store', capacity: 25 },
          },
          { throwOnError: false, logOnError: true },
        )
        expect(prisonerPropertyService.updatePropertyLocation.mock.invocationCallOrder[0]).toBeLessThan(
          auditService.logAuditEvent.mock.invocationCallOrder[0],
        )
      })
  })

  it('rejects an edit that sets capacity below the containers currently held', async () => {
    withActiveCaseload()
    // loc-1 holds 3 containers, so a capacity of 2 must be rejected without calling the API.
    prisonerPropertyService.getPropertyLocations.mockResolvedValue(locations)

    return request(locationAdminApp())
      .post('/admin/locations/loc-1/edit')
      .send({ localName: 'Reception Store', capacity: '2' })
      .expect(400)
      .expect(res => {
        expect(res.text).toContain('Capacity cannot be less than the 3 containers currently stored here')
        expect(prisonerPropertyService.updatePropertyLocation).not.toHaveBeenCalled()
        expect(auditService.logAuditEvent).not.toHaveBeenCalled()
      })
  })

  it('rejects an add with a capacity of 0', async () => {
    withActiveCaseload()

    return request(locationAdminApp())
      .post('/admin/locations/add')
      .send({ localName: 'Reception Store', capacity: '0' })
      .expect(400)
      .expect(res => {
        expect(res.text).toContain('Capacity must be at least 1')
        expect(prisonerPropertyService.createPropertyLocation).not.toHaveBeenCalled()
      })
  })

  it('allows an empty location to be set to a capacity of 0 to take it out of use', async () => {
    withActiveCaseload()
    const emptyLocation = { ...locations[0], containersHeld: 0, availableSpaces: 10 }
    prisonerPropertyService.getPropertyLocations.mockResolvedValue([emptyLocation])
    prisonerPropertyService.updatePropertyLocation.mockResolvedValue(emptyLocation)

    return request(locationAdminApp())
      .post('/admin/locations/loc-1/edit')
      .send({ localName: 'Reception Store', capacity: '0' })
      .expect(302)
      .expect('location', '/admin/locations')
      .expect(() => {
        expect(prisonerPropertyService.updatePropertyLocation).toHaveBeenCalledWith(
          'loc-1',
          { localName: 'Reception Store', capacity: 0 },
          'user1',
        )
      })
  })

  it('rejects setting a capacity of 0 on a location that still holds containers', async () => {
    withActiveCaseload()
    // loc-1 holds 3 containers, so 0 is below-held and rejected without calling the API.
    prisonerPropertyService.getPropertyLocations.mockResolvedValue(locations)

    return request(locationAdminApp())
      .post('/admin/locations/loc-1/edit')
      .send({ localName: 'Reception Store', capacity: '0' })
      .expect(400)
      .expect(res => {
        expect(res.text).toContain('Capacity cannot be less than the 3 containers currently stored here')
        expect(prisonerPropertyService.updatePropertyLocation).not.toHaveBeenCalled()
      })
  })

  it('blocks removal and offers no destructive action when the location still holds containers', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyLocations.mockResolvedValue(locations)

    return request(locationAdminApp())
      .get('/admin/locations/loc-1/remove')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('You cannot remove Reception Store')
        expect(res.text).toContain(
          'Reception Store contains 3 property containers. You must move or remove the containers before you can remove this storage location.',
        )
        expect(res.text).toContain('Back to storage locations')
        // no form, no red button, nothing to submit
        expect(res.text).not.toContain('Remove storage location')
        expect(res.text).not.toContain('Remove Reception Store?')
      })
  })

  it('uses the singular when a blocked location holds exactly one container', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyLocations.mockResolvedValue([
      { ...locations[0], containersHeld: 1, availableSpaces: 9 },
    ])

    return request(locationAdminApp())
      .get('/admin/locations/loc-1/remove')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain(
          'Reception Store contains 1 property container. You must move or remove the container before you can remove this storage location.',
        )
      })
  })

  it('offers the removal confirmation when the location is empty', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyLocations.mockResolvedValue([
      { ...locations[0], containersHeld: 0, availableSpaces: 10 },
    ])

    return request(locationAdminApp())
      .get('/admin/locations/loc-1/remove')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Remove Reception Store?')
        expect(res.text).toContain('This location will no longer be offered as a place to store property')
        expect(res.text).toContain('Remove storage location')
        expect(res.text).not.toContain('You cannot remove')
      })
  })

  it('removes an empty storage location and redirects with a success message', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyLocations.mockResolvedValue(locations)
    prisonerPropertyService.removePropertyLocation.mockResolvedValue(locations[0])

    return request(locationAdminApp())
      .post('/admin/locations/loc-1/remove')
      .expect(302)
      .expect('location', '/admin/locations')
      .expect(() => {
        expect(prisonerPropertyService.removePropertyLocation).toHaveBeenCalledWith('loc-1', 'user1')
        expect(auditService.logAuditEvent).toHaveBeenCalledWith(
          {
            action: 'DELETE_PROPERTY_LOCATION',
            who: 'user1',
            correlationId: expect.any(String),
            subjectType: 'NOT_APPLICABLE',
            details: { prisonId: 'MDI', locationId: 'loc-1', name: 'Reception Store', propertyStorage: false },
          },
          { throwOnError: false, logOnError: true },
        )
        expect(prisonerPropertyService.removePropertyLocation.mock.invocationCallOrder[0]).toBeLessThan(
          auditService.logAuditEvent.mock.invocationCallOrder[0],
        )
        expect(flashProvider).toHaveBeenCalledWith('success', 'Storage location removed.')
      })
  })

  it('flashes an error when removing a location that still holds property', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyLocations.mockResolvedValue(locations)
    prisonerPropertyService.removePropertyLocation.mockRejectedValue({ responseStatus: 409 })

    return request(locationAdminApp())
      .post('/admin/locations/loc-1/remove')
      .expect(302)
      .expect('location', '/admin/locations')
      .expect(() => {
        expect(auditService.logAuditEvent).not.toHaveBeenCalled()
        expect(flashProvider).toHaveBeenCalledWith('error', expect.stringContaining('cannot be removed'))
      })
  })

  it('refuses to remove a storage location that is not at the user prison (MAPB-942)', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyLocations.mockResolvedValue(locations)

    return request(locationAdminApp())
      .post('/admin/locations/loc-at-another-prison/remove')
      .expect(302)
      .expect('location', '/admin/locations')
      .expect(() => {
        expect(prisonerPropertyService.getPropertyLocations).toHaveBeenCalledWith('MDI', 'user1')
        expect(prisonerPropertyService.removePropertyLocation).not.toHaveBeenCalled()
        expect(flashProvider).toHaveBeenCalledWith('error', 'That storage location could not be found.')
      })
  })

  it.each([
    {
      path: '/admin/prisons/MDI',
      body: { active: 'true' },
      action: 'EDIT_PRISON_ACTIVE_STATE',
      redirect: '/admin/prisons',
      success: 'Property is now switched on for MDI.',
    },
    {
      path: '/admin/prisons/MDI/nomis-screen',
      body: { state: 'WARNING' },
      action: 'EDIT_PRISON_NOMIS_SCREEN',
      redirect: '/admin/prisons',
      success: 'A NOMIS property closure warning is now showing for MDI.',
    },
    {
      path: '/admin/locations/add',
      body: { localName: 'Reception Store', capacity: '10' },
      action: 'CREATE_PROPERTY_LOCATION',
      redirect: '/admin/locations',
      success: 'Storage location “Reception Store” added.',
    },
    {
      path: '/admin/locations/loc-1/edit',
      body: { localName: 'Reception Store', capacity: '10' },
      action: 'EDIT_PROPERTY_LOCATION',
      redirect: '/admin/locations',
      success: 'Storage location “Reception Store” updated.',
    },
    {
      path: '/admin/locations/loc-1/remove',
      body: {},
      action: 'DELETE_PROPERTY_LOCATION',
      redirect: '/admin/locations',
      success: 'Storage location removed.',
    },
  ])('keeps the successful response if audit fails for $action', async ({ path, body, action, redirect, success }) => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyLocations.mockResolvedValue(locations)
    prisonerPropertyService.createPropertyLocation.mockResolvedValue(locations[0])
    prisonerPropertyService.updatePropertyLocation.mockResolvedValue(locations[0])
    prisonerPropertyService.removePropertyLocation.mockResolvedValue(locations[0])
    auditService.logAuditEvent.mockRejectedValue(new Error('Audit unavailable'))
    const logError = jest.spyOn(logger, 'error').mockImplementation()

    await request(path.startsWith('/admin/prisons') ? adminApp() : locationAdminApp())
      .post(path)
      .send(body)
      .expect(302)
      .expect('location', redirect)

    expect(auditService.logAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action }), {
      throwOnError: false,
      logOnError: true,
    })
    expect(flashProvider).toHaveBeenCalledWith('success', success)
    expect(logError).toHaveBeenCalledWith(expect.any(Error), 'Failed to audit admin write')
    logError.mockRestore()
  })

  it('shows a manage-property-locations button on the main page for a location admin', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPrisonProperty.mockResolvedValue(emptyPage)

    return request(locationAdminApp())
      .get('/')
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('data-qa="manage-locations-link"')
        expect(res.text).toContain('/admin/locations')
        // The label has to match the heading of the page it opens.
        expect(res.text).toContain('Manage storage locations')
      })
  })

  it('does not show the manage-property-locations button without the location admin role', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPrisonProperty.mockResolvedValue(emptyPage)

    return request(app)
      .get('/')
      .expect(200)
      .expect(res => {
        expect(res.text).not.toContain('data-qa="manage-locations-link"')
      })
  })

  it('remembers a safe returnTo and offers a breadcrumb back to the location search', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyLocations.mockResolvedValue(locations)
    const returnTo = '/prisoner/A1234BC/add-container/location/0'

    const agent = request.agent(locationAdminApp())
    // Arrive from the search with a returnTo - it is remembered and shown as a breadcrumb.
    await agent
      .get(`/admin/locations?returnTo=${encodeURIComponent(returnTo)}`)
      .expect(200)
      .expect(res => {
        expect(res.text).toContain('Select a storage location')
        expect(res.text).toContain(returnTo)
      })

    // A later visit without the param still shows it (held in session across the management round-trips).
    await agent
      .get('/admin/locations')
      .expect(200)
      .expect(res => expect(res.text).toContain(returnTo))
  })

  it('ignores an unsafe returnTo', async () => {
    withActiveCaseload()
    prisonerPropertyService.getPropertyLocations.mockResolvedValue(locations)

    return request(locationAdminApp())
      .get('/admin/locations?returnTo=https://evil.example')
      .expect(200)
      .expect(res => {
        expect(res.text).not.toContain('evil.example')
        expect(res.text).not.toContain('Select a storage location')
      })
  })
})
