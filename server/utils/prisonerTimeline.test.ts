import type { PrisonerTimelineItem, PropertyEventType } from '../data/prisonerPropertyApiTypes'
import { buildPrisonerTimeline } from './prisonerTimeline'

const containerEvent = (overrides: Partial<PrisonerTimelineItem> = {}): PrisonerTimelineItem => ({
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
  sealNumber: 'SN880032',
  relatedContainerId: null,
  relatedContainerSealNumber: null,
  containerId: 'c1',
  containerType: 'VALUABLES',
  previousContainerType: null,
  containerSealNumber: 'SN880032',
  containerStatus: 'STORED',
  containerLocationDescription: 'Reception A1',
  ...overrides,
})

const movement = (overrides: Partial<PrisonerTimelineItem> = {}): PrisonerTimelineItem =>
  containerEvent({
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
    containerType: null,
    containerSealNumber: null,
    containerStatus: null,
    containerLocationDescription: null,
    ...overrides,
  })

const titleFor = (eventType: PropertyEventType, overrides: Partial<PrisonerTimelineItem> = {}): string =>
  buildPrisonerTimeline([containerEvent({ eventType, ...overrides })], 'A1234BC')[0].title

describe('buildPrisonerTimeline', () => {
  it('names the sending establishment when receipt is confirmed', () => {
    expect(titleFor('RECEIVED', { fromPrisonName: 'Brixton (HMP)' })).toBe(
      'Property container SN880032 confirmed as received from Brixton (HMP)',
    )
  })

  it('uses a fallback when a receipt has no resolved sending establishment', () => {
    expect(titleFor('RECEIVED')).toBe('Property container SN880032 confirmed as received from another establishment')
  })

  it('omits an unknown seal from a receipt title', () => {
    expect(titleFor('RECEIVED', { sealNumber: null, fromPrisonName: 'Brixton (HMP)' })).toBe(
      'Property container confirmed as received from Brixton (HMP)',
    )
  })

  it('uses added-to-storage wording for linked creation events even if a sending prison name is present', () => {
    expect(titleFor('CREATED_SEALED', { relatedContainerSealNumber: 'OLD', fromPrisonName: 'Brixton (HMP)' })).toBe(
      'Property container SN880032 added to storage at Leeds (HMP), matched to previous seal number OLD',
    )
  })

  it('shows both seals and the sending prison for a receipt', () => {
    expect(
      titleFor('RECEIVED', {
        sealNumber: 'NEW123',
        relatedContainerSealNumber: 'OLD123',
        fromPrisonName: 'Leeds (HMP)',
      }),
    ).toBe(
      'Property container NEW123 confirmed as received from Leeds (HMP), previously recorded with seal number OLD123',
    )
  })

  it.each(['NEW123', 'new123', ' NEW123 ', null, 'MISSING-123'])(
    'does not describe an unchanged or unknown previous seal (%s)',
    previousSeal => {
      expect(
        titleFor('RECEIVED', {
          sealNumber: 'NEW123',
          relatedContainerSealNumber: previousSeal,
          fromPrisonName: 'Leeds (HMP)',
        }),
      ).toBe('Property container NEW123 confirmed as received from Leeds (HMP)')
    },
  )

  it('retains the previous seal when the sending prison name is unavailable', () => {
    expect(titleFor('RECEIVED', { sealNumber: 'NEW123', relatedContainerSealNumber: 'OLD123' })).toBe(
      'Property container NEW123 confirmed as received from another establishment, previously recorded with seal number OLD123',
    )
  })

  it('builds a title sentence per event type using the resolved names and seal', () => {
    expect(titleFor('CREATED_SEALED')).toBe('Property container SN880032 added to storage at Leeds (HMP)')
    expect(titleFor('SEAL_CHANGED')).toBe('Property container details changed — seal number now SN880032')
    expect(titleFor('CONTAINER_TYPE_CHANGE')).toBe(
      'Property container SN880032 details changed — property type now Valuables',
    )
    expect(titleFor('MOVED')).toBe('Property container SN880032 storage location changed')
    expect(titleFor('MOVED', { toStorageLocationType: 'BRANSTON' })).toBe(
      'Property container SN880032 moved to Branston (offsite)',
    )
    expect(titleFor('PRISONER_RECEIVED', { toPrisonName: 'Moorland (HMP & YOI)' })).toBe(
      'Property container SN880032 due for transfer out to Moorland (HMP & YOI)',
    )
    expect(titleFor('PRISONER_RELEASED')).toBe('Property container SN880032 due for return')
    expect(titleFor('DIED_IN_CUSTODY')).toBe('Property container SN880032 due for return following death in custody')
    expect(titleFor('PRISONER_ADMITTED')).toBe(
      'Property container SN880032 requires review following return to custody',
    )
    expect(titleFor('LOCATION_CONFIRMED')).toBe('Property container SN880032 storage location confirmed')
    expect(titleFor('TRANSFERRED', { toPrisonName: 'Isle of Wight (HMP)' })).toBe(
      'Property container SN880032 transferred out to Isle of Wight (HMP)',
    )
    expect(titleFor('RETURNED')).toBe('Property container SN880032 returned to the person')
    expect(titleFor('DISPOSAL_REQUIRED')).toBe('Property container SN880032 due for disposal')
    expect(titleFor('DISPOSED')).toBe('Property container SN880032 disposed of')
    expect(titleFor('COMBINED')).toBe('Property container SN880032 combined into a new property container')
    expect(titleFor('COMBINED', { relatedContainerSealNumber: 'SN991234' })).toBe(
      'Property container SN880032 combined into new property container SN991234',
    )
    expect(titleFor('CREATED_IN_ERROR')).toBe('Property container SN880032 removed — created in error')
    expect(titleFor('REMOVED')).toBe('Property container SN880032 marked as removed from the establishment')
    expect(titleFor('REACTIVATED')).toBe('Property container SN880032 reactivated')
  })

  it('omits the seal from the title when it is not known', () => {
    expect(titleFor('CREATED_SEALED', { sealNumber: null })).toBe('Property container added to storage at Leeds (HMP)')
  })

  it.each([null, '', '  ', 'MISSING-1234567'])(
    'identifies a combined source with no recorded seal when its seal is "%s"',
    sealNumber => {
      expect(
        titleFor('COMBINED', {
          sealNumber,
          relatedContainerId: 'combined',
          relatedContainerSealNumber: 'SN991234',
        }),
      ).toBe('Property container with no seal number recorded combined into new property container SN991234')
    },
  )

  it('worst case with no recorded seal and no related seal', () => {
    expect(titleFor('COMBINED', { sealNumber: null })).toBe(
      'Property container with no seal number recorded combined into a new property container',
    )
  })

  it('identifies combined containers from the source events and keeps their Stored status', () => {
    const [combinedSource, sourceWithoutSeal, combinedContainer, ordinaryContainer] = buildPrisonerTimeline(
      [
        containerEvent({
          eventType: 'COMBINED',
          eventStatus: 'COMBINED',
          sealNumber: 'COMB123',
          relatedContainerId: 'combined',
          relatedContainerSealNumber: 'Test1',
        }),
        containerEvent({
          eventId: 'e2',
          eventType: 'COMBINED',
          eventStatus: 'COMBINED',
          sealNumber: null,
          relatedContainerId: 'combined',
          relatedContainerSealNumber: 'Test1',
        }),
        containerEvent({
          eventId: 'e3',
          eventType: 'CREATED_SEALED',
          eventStatus: 'STORED',
          sealNumber: 'Test1',
          containerId: 'combined',
        }),
        containerEvent({
          eventId: 'e4',
          eventType: 'CREATED_SEALED',
          eventStatus: 'STORED',
          sealNumber: 'Other1',
          containerId: 'ordinary',
        }),
      ],
      'A1234BC',
    )

    expect(combinedSource.title).toBe('Property container COMB123 combined into new property container Test1')
    expect(sourceWithoutSeal.title).toBe(
      'Property container with no seal number recorded combined into new property container Test1',
    )
    expect(combinedSource.tag?.text).toBe('Combined')
    expect(combinedContainer.title).toBe(
      'Property container Test1 added to storage at Leeds (HMP) as a combined container',
    )
    expect(combinedContainer.tag?.text).toBe('Stored')
    expect(ordinaryContainer.title).toBe('Property container Other1 added to storage at Leeds (HMP)')
    expect(ordinaryContainer.tag?.text).toBe('Stored')
  })

  it('omits a placeholder seal from the title, as it would an unknown one', () => {
    expect(titleFor('CREATED_SEALED', { sealNumber: 'MISSING-1234567' })).toBe(
      'Property container added to storage at Leeds (HMP)',
    )
  })

  it('drops the matched-seal clause when the other record only has a placeholder', () => {
    expect(titleFor('CREATED_SEALED', { relatedContainerSealNumber: 'MISSING-42' })).toBe(
      'Property container SN880032 added to storage at Leeds (HMP)',
    )
  })

  it('names what a property type was changed from when the API could determine it', () => {
    expect(titleFor('CONTAINER_TYPE_CHANGE', { containerType: 'EXCESS', previousContainerType: 'STANDARD' })).toBe(
      'Property container SN880032 details changed — property type now Excess (was Standard)',
    )
  })

  it('names only the new property type when there is nothing to have changed from', () => {
    expect(titleFor('CONTAINER_TYPE_CHANGE', { containerType: 'EXCESS', previousContainerType: null })).toBe(
      'Property container SN880032 details changed — property type now Excess',
    )
  })

  it('shows each entry the container details as at that event, not the container as it is now', () => {
    // The API sends the values as at the event; a later change must not rewrite the earlier entry.
    // Newest first, so the type change leads and the creation that predates it follows.
    const [retyped, created] = buildPrisonerTimeline(
      [
        containerEvent({
          eventId: 'e2',
          eventType: 'CONTAINER_TYPE_CHANGE',
          containerType: 'EXCESS',
          previousContainerType: 'STANDARD',
          containerLocationDescription: 'Property Box 1',
        }),
        containerEvent({
          eventId: 'e1',
          eventType: 'CREATED_SEALED',
          containerType: 'STANDARD',
          containerLocationDescription: 'Property Box 1',
        }),
      ],
      'A1234BC',
    )

    expect(retyped.details?.containerType).toBe('Excess')
    expect(created.details?.containerType).toBe('Standard')
  })

  it('names the matched seal on both sides of a transfer in', () => {
    expect(titleFor('CREATED_SEALED', { sealNumber: '124744/2', relatedContainerSealNumber: '124744' })).toBe(
      'Property container 124744/2 added to storage at Leeds (HMP), matched to previous seal number 124744',
    )
    expect(
      titleFor('TRANSFERRED', { toPrisonName: 'Isle of Wight (HMP)', relatedContainerSealNumber: '124744/2' }),
    ).toBe('Property container SN880032 transferred out to Isle of Wight (HMP), matched to new seal number 124744/2')
  })

  it('renders a scheduled-for-release item from its release date, with no tag or details', () => {
    const [row] = buildPrisonerTimeline(
      [
        containerEvent({
          itemType: 'SCHEDULED_FOR_RELEASE',
          eventType: null,
          eventStatus: null,
          eventDate: '2026-08-12',
        }),
      ],
      'A1234BC',
    )
    expect(row.title).toBe('Scheduled for release on 12 August 2026')
    expect(row.tag).toBeNull()
    expect(row.details).toBeNull()
  })

  it('renders a DPS first-used item naming the establishment, with no tag or details', () => {
    const [row] = buildPrisonerTimeline(
      [
        containerEvent({
          itemType: 'DPS_FIRST_USED',
          eventType: null,
          eventStatus: null,
          systemGenerated: true,
          actingEstablishmentName: null,
          toPrisonName: 'Leeds (HMP)',
          containerId: null,
        }),
      ],
      'A1234BC',
    )
    expect(row.title).toBe('Property management started in DPS at Leeds (HMP)')
    expect(row.byline).toBe('System generated')
    expect(row.tag).toBeNull()
    expect(row.details).toBeNull()
  })

  it('maps the event status to a tag, and leaves movement items untagged', () => {
    const [event] = buildPrisonerTimeline([containerEvent({ eventStatus: 'TRANSFER' })], 'A1234BC')
    expect(event.tag).toEqual({ text: 'Transferred out', classes: 'govuk-tag--blue' })

    const [move] = buildPrisonerTimeline([movement()], 'A1234BC')
    expect(move.tag).toBeNull()
  })

  it('builds the byline from the user and acting establishment, or flags system-generated events', () => {
    expect(buildPrisonerTimeline([containerEvent()], 'A1234BC')[0].byline).toBe('by AUSER, Leeds (HMP)')
    expect(buildPrisonerTimeline([containerEvent({ systemGenerated: true })], 'A1234BC')[0].byline).toBe(
      'System generated, Leeds (HMP)',
    )
  })

  it('resolves the acting user to their name when supplied, and falls back to the raw username', () => {
    const names = new Map([['AUSER', 'John Doe']])
    expect(buildPrisonerTimeline([containerEvent()], 'A1234BC', names)[0].byline).toBe('by John Doe, Leeds (HMP)')
    expect(buildPrisonerTimeline([containerEvent({ eventUserId: 'BUSER' })], 'A1234BC', names)[0].byline).toBe(
      'by BUSER, Leeds (HMP)',
    )
  })

  it('renders a prisoner movement as an admission or transfer-in row with no container details', () => {
    const [admission] = buildPrisonerTimeline([movement({ movementKind: 'ADMISSION' })], 'A1234BC')
    expect(admission.title).toBe('Admitted to Moorland (HMP & YOI)')
    expect(admission.byline).toBe('System generated, Moorland (HMP & YOI)')
    expect(admission.details).toBeNull()

    const [transfer] = buildPrisonerTimeline([movement({ movementKind: 'TRANSFER_IN' })], 'A1234BC')
    expect(transfer.title).toBe('Transferred in to Moorland (HMP & YOI)')
  })

  it('appends the receiving prison’s property system to an arrival title when known', () => {
    const [nomis] = buildPrisonerTimeline([movement({ movementKind: 'ADMISSION', propertySystem: 'NOMIS' })], 'A1234BC')
    expect(nomis.title).toBe('Admitted to Moorland (HMP & YOI) — property managed in NOMIS')

    const [dps] = buildPrisonerTimeline([movement({ movementKind: 'TRANSFER_IN', propertySystem: 'DPS' })], 'A1234BC')
    expect(dps.title).toBe('Transferred in to Moorland (HMP & YOI) — property managed in DPS')
  })

  it('exposes the container summary and history link in the expandable details', () => {
    const [row] = buildPrisonerTimeline([containerEvent()], 'A1234BC')
    expect(row.details).toEqual({
      containerType: 'Valuables',
      sealNumber: 'SN880032',
      status: { text: 'Stored', classes: 'govuk-tag--green' },
      locationLabel: 'Storage location',
      location: 'Reception A1',
      historyUrl: '/prisoner/A1234BC/container/c1',
    })
  })

  it('words the details location row by event: transfer names the destination, a removal reads "Removed"', () => {
    const [transfer] = buildPrisonerTimeline(
      [containerEvent({ eventType: 'TRANSFERRED', toPrisonName: 'Isle of Wight (HMP)' })],
      'A1234BC',
    )
    expect(transfer.details).toMatchObject({ locationLabel: 'Transferred to', location: 'Isle of Wight (HMP)' })

    const [returned] = buildPrisonerTimeline([containerEvent({ eventType: 'RETURNED' })], 'A1234BC')
    expect(returned.details).toMatchObject({ locationLabel: 'Storage location', location: 'Removed' })
  })

  describe('a legacy record the clean-up archived', () => {
    const archived = (overrides: Partial<PrisonerTimelineItem> = {}) =>
      containerEvent({
        eventType: 'REMOVED',
        eventStatus: 'REMOVED',
        eventUserId: 'LEGACY_CLEANUP',
        systemGenerated: true,
        legacyCleanup: true,
        containerStatus: 'REMOVED',
        ...overrides,
      })

    it('is titled by its seal and explains why it was archived', () => {
      const [row] = buildPrisonerTimeline([archived()], 'A1234BC')
      expect(row.title).toBe('Seal SN880032 - Legacy property record archived following DPS migration')
      expect(row.description).toBe(
        'This record was automatically archived because it exceeded the applicable retention period before migration to DPS and no further property action was required.',
      )
      expect(row.byline).toBe('System generated, Leeds (HMP)')
    })

    it('leaves out a placeholder seal', () => {
      const [row] = buildPrisonerTimeline([archived({ sealNumber: 'MISSING-1234' })], 'A1234BC')
      expect(row.title).toBe('Legacy property record archived following DPS migration')
    })

    it('shows its last known storage location rather than "Removed"', () => {
      const [row] = buildPrisonerTimeline([archived()], 'A1234BC')
      expect(row.details).toMatchObject({ locationLabel: 'Last known storage location', location: 'Reception A1' })
    })

    it('does not change how a container marked inactive in NOMIS reads', () => {
      const [row] = buildPrisonerTimeline([archived({ legacyCleanup: false, eventUserId: 'NOMIS_USER' })], 'A1234BC')
      expect(row.title).toBe('Property container SN880032 marked as removed from the establishment')
      expect(row.description).toBeNull()
      expect(row.details).toMatchObject({ locationLabel: 'Storage location', location: 'Removed' })
    })

    it('only applies to the archive itself, not to other events the clean-up wrote before the 13-month rule', () => {
      const [row] = buildPrisonerTimeline([archived({ eventType: 'RETURNED', eventStatus: 'RETURNED' })], 'A1234BC')
      expect(row.title).toBe('Property container SN880032 returned to the person')
      expect(row.description).toBeNull()
    })
  })
})
