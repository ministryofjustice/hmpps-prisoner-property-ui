import { expect, test } from '@playwright/test'
import { getSentAuditEvents, login, resetStubs } from '../testUtils'
import prisonerPropertyApi from '../mockApis/prisonerPropertyApi'
import prisonerSearchApi from '../mockApis/prisonerSearchApi'
import PropertyListPage from '../pages/propertyListPage'
import PrisonerPropertyPage from '../pages/prisonerPropertyPage'
import type { PrisonerPropertyContainer, PrisonerPropertyGroup } from '../../server/data/prisonerPropertyApiTypes'

// The signed-in user's active caseload is MDI (Moorland) from login().
const inEstablishmentContainer: PrisonerPropertyContainer = {
  id: 'c1',
  prisonerNumber: 'A1234BC',
  prisonerName: 'John Smith',
  prisonId: 'MDI',
  prisonName: 'Moorland (HMP & YOI)',
  prisonerCurrentPrisonId: 'MDI',
  prisonerCurrentPrisonName: 'Moorland (HMP & YOI)',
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
}

// Held at Leeds, but the prisoner is now at MDI -> due to be transferred in (from MDI's perspective).
const transferInContainer: PrisonerPropertyContainer = {
  ...inEstablishmentContainer,
  id: 'c2',
  prisonId: 'LEI',
  prisonName: 'Leeds (HMP)',
  inPrisonersCurrentPrison: false,
  containerType: 'VALUABLES',
  currentSealNumber: 'SN0002',
  currentStatus: 'DUE_FOR_TRANSFER_OUT',
}

const group: PrisonerPropertyGroup = {
  prisonerNumber: 'A1234BC',
  prisonerName: 'John Smith',
  prisonerCurrentPrisonId: 'MDI',
  prisonerCurrentPrisonName: 'Moorland (HMP & YOI)',
  containers: [inEstablishmentContainer],
}

test.describe('Person property view', () => {
  test.afterEach(async () => {
    await resetStubs()
  })

  test('variant A: prisoner is here - property in this establishment plus property due to transfer in', async ({
    page,
  }) => {
    await login(page)
    await prisonerPropertyApi.stubGetPrisonProperty({ prisonId: 'MDI', groups: [group], priority: 1 })
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [inEstablishmentContainer, transferInContainer],
      priority: 1,
    })
    await page.goto('/')

    const listPage = await PropertyListPage.verifyOnPage(page)
    await listPage.prisonerHeadings.getByRole('link', { name: /John Smith/ }).click()

    await expect(page).toHaveURL(/\/prisoner\/A1234BC$/)
    const prisonerPage = await PrisonerPropertyPage.verifyOnPage(page)

    await expect(prisonerPage.name).toContainText('John Smith')
    await expect(prisonerPage.leftWarning).toBeHidden()

    await expect(prisonerPage.inEstablishment.getByRole('cell', { name: 'SN0001' })).toBeVisible()
    await expect(prisonerPage.inEstablishment.getByRole('cell', { name: 'Stored' })).toBeVisible()

    await expect(prisonerPage.dueTransferIn.getByRole('cell', { name: 'SN0002' })).toBeVisible()
    await expect(prisonerPage.dueTransferIn.getByRole('cell', { name: 'Leeds (HMP)' })).toBeVisible()
    await expect(prisonerPage.dueTransferIn.getByRole('cell', { name: 'Due for transfer in' })).toBeVisible()
  })

  test('sends page view events to HMPPS Audit', async ({ page }) => {
    await login(page)
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [inEstablishmentContainer],
      priority: 1,
    })
    await page.goto('/prisoner/A1234BC')
    await PrisonerPropertyPage.verifyOnPage(page)

    // Signing in lands on the establishment list first, so filter to this page's events. `who` is the
    // username from the auth token, which the audit middleware reads before setUpCurrentUser runs.
    const events = await getSentAuditEvents(4)
    const pageUrl = JSON.stringify({ pageUrl: '/prisoner/A1234BC' })
    expect(events.filter(event => event.details === pageUrl)).toEqual([
      {
        what: 'VIEW_PRISONER_PROPERTY_PAGE_SUCCESS',
        who: 'USER1',
        service: 'hmpps-prisoner-property-ui',
        subjectId: 'A1234BC',
        subjectType: 'PRISONER_ID',
        details: pageUrl,
      },
      {
        what: 'VIEW_PRISONER_PROPERTY_PAGE_ATTEMPT',
        who: 'USER1',
        service: 'hmpps-prisoner-property-ui',
        subjectId: 'A1234BC',
        subjectType: 'PRISONER_ID',
        details: pageUrl,
      },
    ])

    // The banner requests the prisoner photo on every prisoner page, so auditing it would double
    // count every view. It must be excluded.
    expect(events.filter(event => event.details?.includes('/image'))).toEqual([])
  })

  test('variant B: prisoner has left - warning, due for transfer out and prisoner establishment column', async ({
    page,
  }) => {
    const leftBehind: PrisonerPropertyContainer = {
      ...inEstablishmentContainer,
      id: 'c3',
      prisonId: 'MDI',
      prisonerCurrentPrisonId: 'IWI',
      prisonerCurrentPrisonName: 'Isle of Wight (HMP)',
      inPrisonersCurrentPrison: false,
      currentSealNumber: 'SN0003',
      currentStatus: 'DUE_FOR_TRANSFER_OUT',
    }
    await login(page)
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [leftBehind],
      priority: 1,
    })
    await page.goto('/prisoner/A1234BC')

    const prisonerPage = await PrisonerPropertyPage.verifyOnPage(page)
    await expect(prisonerPage.leftWarning).toContainText('no longer in this establishment')
    await expect(prisonerPage.inEstablishment.getByRole('cell', { name: 'SN0003' })).toBeVisible()
    await expect(prisonerPage.inEstablishment.getByRole('cell', { name: 'Due for transfer out' })).toBeVisible()
    await expect(prisonerPage.inEstablishment.getByRole('cell', { name: 'Isle of Wight (HMP)' })).toBeVisible()
    await expect(prisonerPage.dueTransferIn).toBeHidden()
  })

  test('shows a breadcrumb back to Digital Prison Services and the property list', async ({ page }) => {
    await login(page)
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [inEstablishmentContainer],
      priority: 1,
    })
    await page.goto('/prisoner/A1234BC')

    const prisonerPage = await PrisonerPropertyPage.verifyOnPage(page)
    await expect(prisonerPage.breadcrumbs.getByRole('link', { name: 'Digital Prison Services' })).toBeVisible()
    await expect(prisonerPage.breadcrumbs.getByRole('link', { name: 'Prisoner property' })).toHaveAttribute('href', '/')
  })

  test('leads back to the prisoner profile, on every tab, for someone who came from it', async ({ page }) => {
    await login(page)
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [inEstablishmentContainer],
      priority: 1,
    })
    await prisonerPropertyApi.stubGetPrisonerPropertyHistory()
    await page.goto('/prisoner/A1234BC?returnToService=prisonerProfile')

    const prisonerPage = await PrisonerPropertyPage.verifyOnPage(page)
    const profileCrumb = prisonerPage.breadcrumbs.locator('[data-qa="breadcrumb-profile"]')
    await expect(profileCrumb).toHaveAttribute('href', /\/prisoner\/A1234BC$/)
    await expect(prisonerPage.breadcrumbs.getByRole('link', { name: 'Prisoner property' })).toHaveCount(0)

    await page.getByTestId('tab-history').click()
    await expect(profileCrumb).toHaveAttribute('href', /\/prisoner\/A1234BC$/)
  })

  test('shows selection, per-row actions and the combine button for a user with the manage role', async ({ page }) => {
    await login(page, { roles: ['ROLE_PRISONERPROP__MANAGE'] })
    // two containers, because the selection controls only appear when combining is possible
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [inEstablishmentContainer, { ...inEstablishmentContainer, id: 'c2', currentSealNumber: 'SN0002' }],
      priority: 1,
    })
    await page.goto('/prisoner/A1234BC')

    const prisonerPage = await PrisonerPropertyPage.verifyOnPage(page)
    await expect(prisonerPage.selectAllHeader).toBeVisible()
    // MOJ multi-select injects a "Select all" toggle into the header, plus a per-row checkbox.
    await expect(prisonerPage.inEstablishment.getByRole('checkbox', { name: 'Select all' })).toBeVisible()
    await expect(prisonerPage.inEstablishment.getByRole('checkbox', { name: 'Select SN0001' })).toBeVisible()
    // One action, not two: removal is reached from the manage screen.
    await expect(prisonerPage.inEstablishment.getByRole('link', { name: 'Manage' }).first()).toBeVisible()
    await expect(prisonerPage.inEstablishment.getByRole('link', { name: 'Remove' })).toHaveCount(0)
    await expect(prisonerPage.combineButton).toBeVisible()
  })

  test('hides selection and the combine button when the person has only one container', async ({ page }) => {
    await login(page, { roles: ['ROLE_PRISONERPROP__MANAGE'] })
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [inEstablishmentContainer],
      priority: 1,
    })
    await page.goto('/prisoner/A1234BC')

    const prisonerPage = await PrisonerPropertyPage.verifyOnPage(page)
    // combining needs two, so the controls would start a journey that cannot finish
    await expect(prisonerPage.selectAllHeader).toBeHidden()
    await expect(prisonerPage.inEstablishment.getByRole('checkbox')).toBeHidden()
    await expect(prisonerPage.combineButton).toBeHidden()
    // the per-container Manage link is unaffected
    await expect(prisonerPage.inEstablishment.getByRole('link', { name: 'Manage' })).toBeVisible()
  })

  test('hides selection, actions and the combine button from a user without the manage role', async ({ page }) => {
    await login(page)
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [inEstablishmentContainer],
      priority: 1,
    })
    await page.goto('/prisoner/A1234BC')

    const prisonerPage = await PrisonerPropertyPage.verifyOnPage(page)
    await expect(prisonerPage.selectAllHeader).toBeHidden()
    await expect(prisonerPage.inEstablishment.getByRole('checkbox')).toBeHidden()
    await expect(prisonerPage.combineButton).toBeHidden()
  })

  test('sorts the in-establishment table by last updated when the column header is clicked', async ({ page }) => {
    const older: PrisonerPropertyContainer = {
      ...inEstablishmentContainer,
      id: 'c-old',
      currentSealNumber: 'SN-OLD',
      createDateTime: '2020-01-01T10:00:00',
      lastUpdatedDateTime: '2021-01-01T10:00:00',
    }
    const newer: PrisonerPropertyContainer = {
      ...inEstablishmentContainer,
      id: 'c-new',
      currentSealNumber: 'SN-NEW',
      // Created first but changed most recently, so sorting by creation would put it first instead.
      createDateTime: '2019-01-01T10:00:00',
      lastUpdatedDateTime: '2026-12-31T10:00:00',
    }
    await login(page)
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [newer, older],
      priority: 1,
    })
    await page.goto('/prisoner/A1234BC')

    const prisonerPage = await PrisonerPropertyPage.verifyOnPage(page)
    // Sortable-table wraps the header text in a button.
    await prisonerPage.inEstablishment.getByRole('button', { name: 'Last updated' }).click()
    const firstRowSeal = prisonerPage.inEstablishment.locator('tbody tr').first().getByRole('cell').first()
    await expect(firstRowSeal).toContainText('SN-OLD')
  })

  test('shows an empty state when the prisoner has no property', async ({ page }) => {
    await login(page)
    await prisonerPropertyApi.stubGetPropertyForPrisoner({ prisonerNumber: 'A1234BC', containers: [], priority: 1 })
    await page.goto('/prisoner/A1234BC')

    const prisonerPage = await PrisonerPropertyPage.verifyOnPage(page)
    await expect(prisonerPage.noResults).toBeVisible()
  })

  test('shows the prisoner banner with cell number and status when the prisoner is in this establishment', async ({
    page,
  }) => {
    await login(page)
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [inEstablishmentContainer],
      priority: 1,
    })
    await page.goto('/prisoner/A1234BC')

    const prisonerPage = await PrisonerPropertyPage.verifyOnPage(page)
    await expect(prisonerPage.banner).toBeVisible()
    await expect(prisonerPage.bannerName).toContainText('Smith, John')
    await expect(prisonerPage.bannerPrisonerNumber).toContainText('A1234BC')
    // dates of birth are written in full, per MOJ guidance
    await expect(prisonerPage.bannerDob).toContainText('1 January 2001')
    await expect(prisonerPage.bannerEstablishment).toContainText('Moorland (HMP & YOI)')
    await expect(prisonerPage.bannerCell).toContainText('F-3-042')
    await expect(prisonerPage.bannerStatus).toContainText('ACTIVE IN')
  })

  test('hides cell number and status from the banner when the prisoner is not in this establishment', async ({
    page,
  }) => {
    await login(page)
    // Prisoner is now at Leeds, not the viewing caseload (MDI).
    await prisonerSearchApi.stubGetPrisoner({
      prisoner: {
        prisonerNumber: 'A1234BC',
        firstName: 'John',
        lastName: 'Smith',
        dateOfBirth: '2001-01-01',
        prisonId: 'LEI',
        prisonName: 'Leeds (HMP)',
        cellLocation: 'A-1-001',
        status: 'ACTIVE OUT',
      },
      priority: 1,
    })
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [inEstablishmentContainer],
      priority: 1,
    })
    await page.goto('/prisoner/A1234BC')

    const prisonerPage = await PrisonerPropertyPage.verifyOnPage(page)
    await expect(prisonerPage.banner).toBeVisible()
    await expect(prisonerPage.bannerName).toContainText('Smith, John')
    await expect(prisonerPage.bannerCell).toBeHidden()
    await expect(prisonerPage.bannerStatus).toBeHidden()
  })

  test('refuses a prisoner with no link to this prison when their number is typed into the address bar (MAPB-942)', async ({
    page,
  }) => {
    await login(page)
    await prisonerSearchApi.stubGetPrisoner({
      prisoner: {
        prisonerNumber: 'A1234BC',
        firstName: 'John',
        lastName: 'Smith',
        dateOfBirth: '2001-01-01',
        prisonId: 'LEI',
        prisonName: 'Leeds (HMP)',
        cellLocation: 'A-1-001',
        status: 'ACTIVE IN',
      },
      priority: 1,
    })
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [transferInContainer],
      priority: 1,
    })
    await prisonerSearchApi.stubGetPrisonerImage({ prisonerNumber: 'A1234BC', priority: 1 }, 200)

    const pageResponse = await page.goto('/prisoner/A1234BC')
    expect(pageResponse?.status()).toBe(404)
    // Nothing about the prisoner or their property is shown. (The signed-in stub user is also a Smith.)
    await expect(page.getByTestId('prisoner-banner')).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText('Smith, John')
    await expect(page.locator('body')).not.toContainText('SN0002')

    const imageResponse = await page.goto('/prisoner/A1234BC/image')
    expect(imageResponse?.status()).toBe(404)
  })

  test('shows only the property held here for a released prisoner, without the released prisoner viewing role (MAPB-942)', async ({
    page,
  }) => {
    await login(page)
    await prisonerSearchApi.stubGetPrisoner({
      prisoner: {
        prisonerNumber: 'A1234BC',
        firstName: 'John',
        lastName: 'Smith',
        dateOfBirth: '2001-01-01',
        prisonId: 'OUT',
        prisonName: null,
        cellLocation: null,
        status: 'INACTIVE OUT',
      },
      priority: 1,
    })
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [
        { ...inEstablishmentContainer, prisonerCurrentPrisonId: 'OUT', prisonerMovementStatus: 'RELEASED' },
        { ...transferInContainer, prisonerCurrentPrisonId: 'OUT', prisonerMovementStatus: 'RELEASED' },
      ],
      priority: 1,
    })
    await page.goto('/prisoner/A1234BC')

    const prisonerPage = await PrisonerPropertyPage.verifyOnPage(page)
    await expect(prisonerPage.inEstablishment.getByRole('cell', { name: 'SN0001' })).toBeVisible()
    await expect(page.locator('body')).not.toContainText('SN0002')
    // The DPS prisoner profile would refuse this user, so the name is not a link to it.
    await expect(prisonerPage.bannerName).toContainText('Smith, John')
    await expect(page.getByRole('link', { name: 'Smith, John' })).toHaveCount(0)
  })
})
