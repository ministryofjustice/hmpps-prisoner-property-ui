import { expect, test } from '@playwright/test'
import { login, resetStubs } from '../testUtils'
import prisonerPropertyApi from '../mockApis/prisonerPropertyApi'
import PrisonerPropertyPage from '../pages/prisonerPropertyPage'
import ChangeContainerDetailsPage from '../pages/changeContainerDetailsPage'
import RemoveContainerReasonPage from '../pages/removeContainerReasonPage'
import RemoveContainerInterruptionPage from '../pages/removeContainerInterruptionPage'
import RemoveContainerCheckAnswersPage from '../pages/removeContainerCheckAnswersPage'
import type { PrisonerPropertyContainer } from '../../server/data/prisonerPropertyApiTypes'

const existingContainer: PrisonerPropertyContainer = {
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

test.describe('Remove a property container', () => {
  test.afterEach(async () => {
    await resetStubs()
  })

  test('removes a container as returned and shows a success banner', async ({ page }) => {
    await login(page, { roles: ['ROLE_PRISONERPROP__MANAGE'] })
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [existingContainer],
      priority: 1,
    })
    await prisonerPropertyApi.stubRemoveContainer({ id: 'c1', container: existingContainer, priority: 1 })

    await page.goto('/prisoner/A1234BC')
    const personPage = await PrisonerPropertyPage.verifyOnPage(page)
    // Removal is only reachable through Manage now, so the spec takes the route staff will.
    await personPage.inEstablishment.getByTestId('manage-link').first().click()
    const managePage = await ChangeContainerDetailsPage.verifyOnPage(page)
    await managePage.removeButton.click()

    const reasonPage = await RemoveContainerReasonPage.verifyOnPage(page)
    await expect(reasonPage.heading).toContainText('SN0001')
    await reasonPage.chooseReason('The property was returned')
    // this step only saves the reason and moves on, so it is not labelled as a removal
    await expect(reasonPage.remove).toHaveText('Save and continue')
    await reasonPage.remove.click()

    const checkPage = await RemoveContainerCheckAnswersPage.verifyOnPage(page)
    await expect(checkPage.heading).toHaveText('Check your answers before removing the property container')
    // removal cannot be undone, so the final action is a warning button
    await expect(checkPage.confirm).toHaveText('Remove property container')
    await expect(checkPage.confirm).toHaveClass(/govuk-button--warning/)
    await expect(checkPage.containerSummary).toContainText('Returned')
    await expect(checkPage.containerSummary).toContainText('Date property returned')
    await checkPage.confirm.click()

    await expect(page).toHaveURL(/\/prisoner\/A1234BC$/)
    const backPage = await PrisonerPropertyPage.verifyOnPage(page)
    await expect(backPage.successBanner).toContainText('Property container removed')
  })

  test('reveals the receiving establishment only for a transfer', async ({ page }) => {
    await login(page, { roles: ['ROLE_PRISONERPROP__MANAGE'] })
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [existingContainer],
      priority: 1,
    })
    await prisonerPropertyApi.stubGetAllAgencies({
      agencies: [{ agencyId: 'LEI', name: 'Leeds (HMP)', active: true }],
    })

    await page.goto('/prisoner/A1234BC/remove-container/c1?from=person')
    const reasonPage = await RemoveContainerReasonPage.verifyOnPage(page)
    const establishment = page.getByLabel('Receiving establishment')
    await expect(establishment).toBeHidden()

    await reasonPage.chooseReason('The property was transferred to another establishment')
    await expect(establishment).toBeVisible()
    await expect(establishment).toHaveValue('')
    await reasonPage.remove.click()
    await expect(
      page.getByText('Select the establishment where the property container is being sent to').first(),
    ).toBeVisible()
    await expect(establishment).toBeVisible()

    await reasonPage.chooseReason('The property was returned')
    await expect(establishment).toBeHidden()
    await reasonPage.chooseReason('The property was transferred to another establishment')
    await expect(establishment).toBeVisible()
    await establishment.selectOption('LEI')
    await reasonPage.remove.click()
    const interruptionPage = await RemoveContainerInterruptionPage.verifyOnPage(page)
    await interruptionPage.continue.click()
    await expect(page).toHaveURL(/\/remove-container\/c1\/check$/)
    const checkPage = await RemoveContainerCheckAnswersPage.verifyOnPage(page)
    await expect(checkPage.containerSummary.locator('.govuk-summary-list__row')).toHaveCount(6)
    await expect(checkPage.containerSummary).toContainText('Receiving establishment')
    await expect(checkPage.containerSummary).toContainText('Leeds (HMP)')
  })

  test('warns with an interruption when transferring before the prisoner has been received elsewhere', async ({
    page,
  }) => {
    await login(page, { roles: ['ROLE_PRISONERPROP__MANAGE'] })
    await prisonerPropertyApi.stubGetPropertyForPrisoner({
      prisonerNumber: 'A1234BC',
      containers: [existingContainer],
      priority: 1,
    })
    await prisonerPropertyApi.stubGetAllAgencies({
      agencies: [{ agencyId: 'LEI', name: 'Leeds (HMP)', active: true }],
    })

    await page.goto('/prisoner/A1234BC/remove-container/c1?from=person')
    const reasonPage = await RemoveContainerReasonPage.verifyOnPage(page)
    await reasonPage.chooseReason('The property was transferred to another establishment')
    await page.getByLabel('Receiving establishment').selectOption('LEI')
    await reasonPage.remove.click()

    const interruptionPage = await RemoveContainerInterruptionPage.verifyOnPage(page)
    await expect(interruptionPage.panel).toContainText('John Smith has not been received into Leeds (HMP)')
    await expect(interruptionPage.panel).toContainText(
      'Continue if you know the person and property will both be moved at the same time.',
    )
    await interruptionPage.continue.click()
    await RemoveContainerCheckAnswersPage.verifyOnPage(page)
  })

  test('refuses the journey for a user without the manage role', async ({ page }) => {
    await login(page)

    await page.goto('/prisoner/A1234BC/remove-container/c1')
    await expect(page.locator('h1')).toContainText('Authorisation Error')
  })
})
