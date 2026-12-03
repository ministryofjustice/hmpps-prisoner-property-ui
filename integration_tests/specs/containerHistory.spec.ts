import { expect, test } from '@playwright/test'
import { login, resetStubs } from '../testUtils'
import prisonerPropertyApi from '../mockApis/prisonerPropertyApi'
import manageUsersApi from '../mockApis/manageUsersApi'
import ContainerHistoryPage from '../pages/containerHistoryPage'
import type { PrisonerPropertyContainer, PropertyEvent } from '../../server/data/prisonerPropertyApiTypes'

const container: PrisonerPropertyContainer = {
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
}

const baseEvent = {
  sealNumber: null,
  fromInternalLocationId: null,
  toInternalLocationId: null,
  toStorageLocationType: null,
  fromPrisonId: null,
  fromPrisonName: null,
  toPrisonId: null,
  toPrisonName: null,
  containerType: 'STANDARD' as const,
  previousContainerType: null,
  eventDate: null,
  relatedContainerId: null,
  relatedContainerSealNumber: null,
}

const events: PropertyEvent[] = [
  {
    ...baseEvent,
    id: 'e3',
    eventType: 'TRANSFERRED',
    eventDateTime: '2026-06-03T09:00:00',
    eventUserId: 'BUSER',
    fromPrisonId: 'MDI',
    fromPrisonName: 'Moorland (HMP & YOI)',
    toPrisonId: 'LEI',
    toPrisonName: 'Leeds (HMP)',
  },
  {
    ...baseEvent,
    id: 'e2',
    eventType: 'MOVED',
    eventDateTime: '2026-06-02T14:30:00',
    eventUserId: 'BUSER',
    toStorageLocationType: 'BRANSTON',
  },
  {
    ...baseEvent,
    id: 'e1',
    eventType: 'CREATED_SEALED',
    eventDateTime: '2026-06-01T10:00:00',
    eventUserId: 'AUSER',
    sealNumber: 'SN0001',
  },
]

test.describe('Container history timeline', () => {
  test.afterEach(async () => {
    await resetStubs()
  })

  test('renders a container timeline', async ({ page }) => {
    await login(page)
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [container],
      priority: 1,
    })
    await prisonerPropertyApi.stubGetContainerEvents({ id: 'c1', events, priority: 1 })
    await manageUsersApi.stubGetUser({ username: 'AUSER', name: 'John Doe' })
    await manageUsersApi.stubGetUser({ username: 'BUSER', name: 'Brian User' })
    await page.goto('/prisoner/A1234BC/container/c1')

    const historyPage = await ContainerHistoryPage.verifyOnPage(page)

    await expect(historyPage.summary).toContainText('SN0001')
    await expect(historyPage.summary).toContainText('A1234BC')
    await expect(historyPage.timeline).toContainText('Storage location changed')
    await expect(historyPage.timeline).toContainText('Moved to Branston (offsite)')
    await expect(historyPage.timeline).toContainText('Added to storage')
    // the transfer shows the resolved destination prison name, not the raw id
    await expect(historyPage.timeline).toContainText('Transferred to another establishment (Leeds (HMP))')
    await expect(historyPage.timeline).not.toContainText('(LEI)')
    // the acting users are resolved to their names, not the raw usernames
    await expect(historyPage.timeline).toContainText('by John Doe')
    await expect(historyPage.timeline).toContainText('by Brian User')
    await expect(historyPage.timeline).not.toContainText('by AUSER')
  })

  for (const eventType of ['RECEIVED', 'CREATED_SEALED'] as const) {
    test(`shows both seals for ${eventType}`, async ({ page }) => {
      await login(page)
      await prisonerPropertyApi.stubGetPropertyForPrisoner({ containers: [container], priority: 1 })
      await prisonerPropertyApi.stubGetContainerEvents({
        id: 'c1',
        events: [
          {
            ...baseEvent,
            id: 'received-create',
            eventType,
            eventDateTime: '2026-06-01T10:00:00',
            eventUserId: 'AUSER',
            sealNumber: 'NEW123',
            relatedContainerSealNumber: 'OLD123',
            fromPrisonId: eventType === 'RECEIVED' ? 'LEI' : null,
            fromPrisonName: eventType === 'RECEIVED' ? 'Leeds (HMP)' : null,
          },
        ],
        priority: 1,
      })
      await manageUsersApi.stubGetUser({ username: 'AUSER', name: 'John Doe' })
      await page.goto('/prisoner/A1234BC/container/c1')

      const historyPage = await ContainerHistoryPage.verifyOnPage(page)
      const description =
        eventType === 'RECEIVED'
          ? 'Confirmed as received from Leeds (HMP). Added to storage with seal number NEW123. Previously recorded with seal number OLD123.'
          : 'Added to storage with seal number NEW123. Matched to previous seal number OLD123.'
      await expect(historyPage.timeline).toContainText(
        eventType === 'RECEIVED' ? 'Confirmed as received' : 'Added to storage',
      )
      await expect(historyPage.timeline).toContainText(description)
    })
  }

  test('words a legacy record the clean-up archived', async ({ page }) => {
    await login(page)
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [{ ...container, currentStatus: 'REMOVED', removalOutcome: 'REMOVED', locationDescription: null }],
      priority: 1,
    })
    await prisonerPropertyApi.stubGetContainerEvents({
      id: 'c1',
      events: [
        {
          ...baseEvent,
          id: 'e2',
          eventType: 'REMOVED',
          eventDateTime: '2026-10-02T09:00:00',
          eventUserId: 'LEGACY_CLEANUP',
          legacyCleanup: true,
          eventDate: '2024-06-01',
        },
        events[events.length - 1],
      ],
      priority: 1,
    })
    await manageUsersApi.stubGetUser({ username: 'AUSER', name: 'John Doe' })
    await page.goto('/prisoner/A1234BC/container/c1')

    const historyPage = await ContainerHistoryPage.verifyOnPage(page)
    await expect(historyPage.timeline).toContainText(
      'Seal SN0001 - Legacy property record archived following DPS migration',
    )
    await expect(historyPage.timeline).toContainText(
      'This record was automatically archived because it exceeded the applicable retention period before migration to DPS and no further property action was required.',
    )
    await expect(historyPage.timeline).toContainText('Legacy property clean-up')
  })

  test('shows an empty state when the container has no events', async ({ page }) => {
    await login(page)
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [container],
      priority: 1,
    })
    await prisonerPropertyApi.stubGetContainerEvents({ id: 'c1', events: [], priority: 1 })
    await page.goto('/prisoner/A1234BC/container/c1')

    const historyPage = await ContainerHistoryPage.verifyOnPage(page)
    await expect(historyPage.noEvents).toBeVisible()
  })
})
