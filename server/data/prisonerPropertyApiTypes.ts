// Types mirroring the responses from hmpps-prisoner-property-api.
// See PrisonerPropertyContainerDto / PrisonerPropertyGroupDto in the API for the source of truth.

export type ContainerStatus =
  | 'STORED'
  | 'DUE_FOR_TRANSFER_OUT'
  | 'DUE_FOR_RETURN'
  // The person was admitted while this property was held from before; staff must confirm where it is.
  | 'REVIEW_REQUIRED'
  | 'DISPOSAL_REQUIRED'
  | 'DISPOSED'
  | 'RETURNED'
  | 'TRANSFER'
  | 'COMBINED'
  | 'CREATED_IN_ERROR'
  // Removed from the establishment, reason unknown - what a NOMIS "inactive" container maps to. Reversible.
  | 'REMOVED'

export type ContainerType = 'STANDARD' | 'EXCESS' | 'VALUABLES' | 'CONFISCATED'

export type StorageLocationType = 'INTERNAL' | 'BRANSTON'

export type RemovalOutcome = 'DISPOSED' | 'RETURNED' | 'TRANSFERRED' | 'COMBINED' | 'CREATED_IN_ERROR' | 'REMOVED'

// Where the prisoner is, from prisoner-search: held in an establishment, in transit between prisons, or released.
export type PrisonerMovementStatus = 'IN_ESTABLISHMENT' | 'IN_TRANSIT' | 'RELEASED'

export interface PrisonerPropertyContainer {
  id: string
  prisonerNumber: string
  prisonerName: string | null
  prisonId: string
  prisonName: string | null
  prisonerCurrentPrisonId?: string | null
  prisonerCurrentPrisonName?: string | null
  prisonerMovementStatus?: PrisonerMovementStatus | null
  inPrisonersCurrentPrison: boolean
  // The prison this container is due to arrive at, when it is incoming there: either due for transfer out
  // (owner has moved, property still at its holding prison) or transferred out but not yet logged at the
  // destination ("in transit"). Null once the destination has logged it, or when it is not incoming.
  receivingPrisonId?: string | null
  containerType: ContainerType
  currentSealNumber: string | null
  currentStatus: ContainerStatus
  currentLocation: string | null
  currentLocationType: StorageLocationType | null
  locationDescription: string | null
  proposedDisposalDate: string | null
  removalOutcome: RemovalOutcome | null
  removalDate: string | null
  createDateTime: string
  // When a person last changed the container, in DPS or NOMIS. Automatic changes (due for return or
  // transfer when the prisoner moves) do not move it. Shown as "Last updated".
  lastUpdatedDateTime: string
  createdByUserId: string
}

// A single prisoner's property containers, grouped for the establishment-wide list. The list endpoint
// pages by prisoner (a prisoner's containers are never split across a page boundary).
export interface PrisonerPropertyGroup {
  prisonerNumber: string
  prisonerName: string | null
  prisonerCurrentPrisonId: string | null
  prisonerCurrentPrisonName: string | null
  prisonerMovementStatus?: PrisonerMovementStatus | null
  containers: PrisonerPropertyContainer[]
}

// Whole-prison property summary counts for the establishment summary tiles
// (GET /property-containers/prison/{prisonId}/summary). See PrisonPropertySummaryDto in the API.
export interface PrisonPropertySummary {
  availableStorageSpaces: number
  storedOnSite: number
  dueToTransferOut: number
  dueToBeReturned: number
  dueToBeDisposed: number
}

export type PropertyEventType =
  | 'CREATED_SEALED'
  | 'SEAL_CHANGED'
  | 'CONTAINER_TYPE_CHANGE'
  | 'MOVED'
  | 'PRISONER_RECEIVED'
  | 'PRISONER_RELEASED'
  | 'DIED_IN_CUSTODY'
  // The person was admitted while the property was held from before, and staff later confirmed where it is.
  | 'PRISONER_ADMITTED'
  | 'LOCATION_CONFIRMED'
  | 'TRANSFERRED'
  | 'RECEIVED'
  | 'RETURNED'
  | 'DISPOSAL_REQUIRED'
  | 'DISPOSED'
  | 'COMBINED'
  | 'CREATED_IN_ERROR'
  // Removed from the establishment (a NOMIS "inactive" container), and its reversal back to active storage.
  | 'REMOVED'
  | 'REACTIVATED'

// A single event in a container's history (GET /property-containers/{id}/events), newest first.
// See PropertyEventDto in the API for the source of truth. Each event carries only the fields
// relevant to it; the rest are null.
export interface PropertyEvent {
  id: string
  eventType: PropertyEventType
  eventDateTime: string
  eventUserId: string
  // Set when a legacy clean-up job wrote the event: on a REMOVED event, the record was archived under the
  // 13-month retention rule rather than marked inactive in NOMIS.
  legacyCleanup?: boolean
  sealNumber: string | null
  fromInternalLocationId: string | null
  toInternalLocationId: string | null
  toStorageLocationType: StorageLocationType | null
  fromPrisonId: string | null
  fromPrisonName: string | null
  toPrisonId: string | null
  toPrisonName: string | null
  // The container's type as at this event (snapshotted for the durable history).
  containerType: ContainerType
  // The type immediately before this event, so a type change reads "changed from X to Y". Null when there is
  // no earlier event, and null for events predating the snapshot column (whose backfill left every event
  // carrying the same type) - so callers must fall back to naming only the new type.
  previousContainerType: ContainerType | null
  eventDate: string | null
  relatedContainerId: string | null
  // For a COMBINED event, the seal number of the container the sources were combined into.
  relatedContainerSealNumber: string | null
}

export type TimelineItemType = 'CONTAINER_EVENT' | 'PRISONER_MOVEMENT' | 'SCHEDULED_FOR_RELEASE' | 'DPS_FIRST_USED'

// A single item in a prisoner's whole-property history timeline
// (GET /property-containers/prisoner/{prisonerNumber}/events), newest first. See
// PrisonerTimelineItemDto in the API for the source of truth. Prison and location ids are already
// resolved to names; seal number and acting establishment are the values as at that point in the
// container's history. Container fields are null for prisoner-movement items.
// For a prisoner-movement item, whether it was an initial admission into custody or a transfer in from another prison.
export type MovementKind = 'ADMISSION' | 'TRANSFER_IN'

// For a prisoner-movement item, whether the receiving establishment was managing property in DPS or NOMIS
// at the date of arrival.
export type PropertySystem = 'DPS' | 'NOMIS'

export interface PrisonerTimelineItem {
  itemType: TimelineItemType
  movementKind: MovementKind | null
  propertySystem: PropertySystem | null
  eventId: string
  eventType: PropertyEventType | null
  eventStatus: ContainerStatus | null
  eventDateTime: string
  eventDate: string | null
  eventUserId: string
  systemGenerated: boolean
  // Set when a legacy clean-up job wrote the event - see PropertyEvent.legacyCleanup.
  legacyCleanup?: boolean
  prisonerName: string | null
  actingEstablishmentName: string | null
  fromPrisonName: string | null
  toPrisonName: string | null
  toStorageLocationType: StorageLocationType | null
  sealNumber: string | null
  relatedContainerId: string | null
  // For a COMBINED event, the seal number of the container the sources were combined into.
  relatedContainerSealNumber: string | null
  containerId: string | null
  // The container* fields below are the values as at this event, not the container's current state, so an
  // entry that predates a later change still reads correctly.
  containerType: ContainerType | null
  // See PropertyEvent.previousContainerType.
  previousContainerType: ContainerType | null
  containerSealNumber: string | null
  containerStatus: ContainerStatus | null
  containerLocationDescription: string | null
}

// A property storage location within a prison (GET /property-containers/prison/{prisonId}/box-locations),
// with its capacity and how many containers it currently holds. Only locations with space are returned.
// See BoxLocationDto in the API.
export interface BoxLocation {
  id: string
  prisonId: string
  code: string
  localName: string | null
  pathHierarchy: string
  name: string
  containerCount: number
  capacity: number
  availableSpaces: number
}

// Payload to create a new container (POST /property-containers). See CreatePropertyContainerRequest
// in the API. Required: prisonerNumber, prisonId, containerType, sealNumber.
export interface CreateContainerRequest {
  prisonerNumber: string
  prisonId: string
  containerType: ContainerType
  sealNumber: string
  previousSealNumber?: string
  internalLocationId?: string
  // Where it's stored: INTERNAL (given by internalLocationId) or BRANSTON (offsite, no location - excess
  // property held offsite). Defaults to INTERNAL when an internalLocationId is given.
  locationType?: StorageLocationType
  proposedDisposalDate?: string
}

// Payload to change a container's editable details (PUT /property-containers/{id}). See
// UpdatePropertyContainerRequest in the API. A full replace of the mutable fields; omit or null
// `internalLocationId` (and `locationType`) to leave the storage location unchanged, or send
// `locationType: 'BRANSTON'` to move excess property offsite.
export interface UpdateContainerRequest {
  containerType: ContainerType
  sealNumber: string
  internalLocationId?: string
  locationType?: StorageLocationType
  proposedDisposalDate?: string
}

// Payload to remove a container from active storage (POST /property-containers/{id}/remove). See
// RemoveContainerRequest in the API. `outcome` is one of RETURNED/DISPOSED/CREATED_IN_ERROR (terminal)
// or TRANSFERRED (reassigns the container to `toPrisonId`, which is then required). `date` defaults to
// today on the API when omitted.
export interface RemoveContainerRequest {
  outcome: RemovalOutcome
  date?: string
  toPrisonId?: string
}

// Payload to combine two or more containers into a new sealed container (POST
// /property-containers/combine). See CombineContainersRequest in the API. The sources must all belong
// to one prisoner + prison and be active. `locationType` defaults to INTERNAL when an internal location
// id is given; use BRANSTON (with no internal location) for off-site excess property.
export interface CombineContainersRequest {
  sourceContainerIds: string[]
  containerType: ContainerType
  sealNumber: string
  internalLocationId?: string
  locationType?: StorageLocationType
}

// Proposed receipt payload (POST /property-containers/{id}/receive). The API derives the sending
// prison, confirming user and timestamp; the existing container is received rather than created.
export interface ReceiveContainerRequest {
  prisonerNumber: string
  receivingPrisonId: string
  sealNumber: string
  internalLocationId?: string
  locationType?: StorageLocationType
}

// Filters + paging for the establishment-wide list (GET /property-containers/prison/{prisonId}).
// `query` is a free-text OR match over prisoner number, seal number and storage location; the other
// filters are exact-match. Omit a field to leave it unfiltered.
export type PersonLocation = 'IN_ESTABLISHMENT' | 'LEFT_ESTABLISHMENT'

export interface PrisonPropertyListQuery {
  query?: string
  prisonerNumber?: string
  sealNumber?: string
  containerType?: ContainerType[]
  status?: ContainerStatus[]
  storageLocation?: string
  includeRemoved?: boolean
  // Where the property's owner currently is, from prisoner-search. Set only when exactly one of the two
  // person-location checkboxes is ticked (both/neither means "everyone", so it's omitted).
  personLocation?: PersonLocation
  // Additionally surface property held at another prison that is due to be transferred in to this
  // establishment (its owner was received here). Additive to the held-here list.
  dueForTransferIn?: boolean
  page?: number
  size?: number
}

// An operational prison returned by /active-prisons for transfer destinations.
export interface Prison {
  prisonId: string
  prisonName: string
}

// A prison and its DPS property-service rollout status. Returned by the admin
// /active-agencies/all list and the toggle; `active` means the property service is switched on.
export interface AgencyStatus {
  agencyId: string
  name: string
  active: boolean
}

// The legacy property clean-up run from the admin console. See LegacyCleanupDtos in the API and
// docs/legacy-cleanup.md there.
export interface CleanupCount {
  containers: number
  prisoners: number
}

export type IneligibleReason =
  | 'CONFISCATED'
  | 'DISPOSAL_DATE_NOT_REACHED'
  | 'UNRESOLVED'
  | 'OWNER_HERE'
  | 'IN_TRANSIT'
  | 'NOT_RELEASED_MOVEMENT'
  | 'NO_MOVEMENT_DATE'
  | 'TOO_RECENT'

// Why the person whose property will be removed left. Whatever the reason, the property is marked as removed.
export type CleanupReason = 'RELEASED' | 'DIED' | 'ESCAPED' | 'TRANSFERRED'

// What a run would close under the fixed 13-month retention rule - property for people who left on or before
// the cut-off date.
export interface LegacyCleanupPreview {
  prisonId: string
  retentionMonths: number
  cutoffDate: string
  generatedAt: string
  toRemove: CleanupCount
  toRemoveByReason: Partial<Record<CleanupReason, CleanupCount>>
  dueForReturnNow: CleanupCount
  dueForTransferOutNow: CleanupCount
  candidates: CleanupCount
  ineligible: Partial<Record<IneligibleReason, CleanupCount>>
  ageBands: { label: string; fromMonths: number; toMonths: number | null; containers: number }[]
}

export type LegacyCleanupJobStatus = 'PENDING' | 'STARTED' | 'FINISHED'
export type LegacyCleanupItemStatus = 'PENDING' | 'PROCESSED' | 'SKIPPED' | 'FAILED'

export interface LegacyCleanupItem {
  containerId: string
  prisonerNumber: string
  // REMOVE since the 13-month rule; RETURN and TRANSFER only on jobs run before it.
  action: 'REMOVE' | 'RETURN' | 'TRANSFER'
  plannedEventDate: string
  plannedToPrisonId: string | null
  status: LegacyCleanupItemStatus
  message: string | null
  processedAt: string | null
}

export interface LegacyCleanupJob {
  id: string
  prisonId: string
  status: LegacyCleanupJobStatus
  // The look-back window in days, only on jobs run before the fixed 13-month rule.
  olderThanDays?: number
  cutoffDate: string
  requestedBy: string
  requestedAt: string
  startTime: string | null
  endTime: string | null
  totalRecords: number
  processedRecords: number
  removedRecords: number
  // Returned and transferred are only ever non-zero on jobs run before the 13-month rule.
  returnedRecords: number
  transferredRecords: number
  skippedRecords: number
  failedRecords: number
  items?: LegacyCleanupItem[]
}

// A property storage location for the management screens, with its capacity and how full it is.
// See PropertyLocationAdminDto in the API.
export interface PropertyLocationAdmin {
  id: string
  prisonId: string
  code: string
  name: string
  locationType?: string
  capacity: number
  containersHeld: number
  availableSpaces: number
}

// Body for adding a property storage location.
export interface CreatePropertyLocationRequest {
  localName: string
  capacity: number
}

// Body for updating a property storage location; omitted fields are left unchanged.
export interface UpdatePropertyLocationRequest {
  localName?: string
  capacity?: number
}

// Minimal shape of a Spring Data `Page<T>` as serialised to JSON.
export interface RestPage<T> {
  content: T[]
  totalElements: number
  totalPages: number
  number: number
  size: number
  numberOfElements: number
  first: boolean
  last: boolean
}
