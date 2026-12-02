import type { AuditEvent } from '@ministryofjustice/hmpps-audit-client'
import { HmppsUser } from '../../interfaces/hmppsUser'
import type { ContainerStatus, ContainerType, RemovalOutcome } from '../../data/prisonerPropertyApiTypes'
import type { PrisonerAccessContext } from '../../middleware/requirePrisonerAccess'

// One container being added within the multi-add journey. Excess property can be stored either off-site at
// Branston (storageChoice 'branston', no internalLocationId) or in a prison location (storageChoice
// 'internal' + internalLocationId); storageChoice is only used for excess and is undefined until chosen.
export interface AddContainerDraft {
  sealNumber?: string
  previousSealNumber?: string
  automaticMatch?: { sealNumber: string; prisonName: string }
  incomingContainer?: {
    id: string
    prisonName: string
    currentStatus: ContainerStatus
    selectedFromMultiple?: boolean
  }
  containerType?: ContainerType
  proposedDisposalDate?: string // ISO yyyy-mm-dd
  storageChoice?: 'branston' | 'internal'
  internalLocationId?: string
  locationName?: string
}

// Working state for the multi-step "add a property container" journey (one or more containers for one
// person). `origin` records where the user started so we return them there afterwards. Cleared on
// confirm/cancel.
export interface AddContainerJourney {
  prisonerNumber: string
  origin: 'list' | 'person'
  containers: AddContainerDraft[]
  incomingChoices?: ({
    field: 'sealNumber' | 'previousSealNumber'
    seal: string
    items: { id: string; text: string; hint: string }[]
  } | null)[]
  // The mode used to resolve drafts; confirmation returns to details if the flag changes.
  receiveContainersEnabledAtResolution?: boolean
  // Successful writes removed from the retry batch after a later container fails.
  completedContainerCount?: number
}

// Working state for the multi-step "remove a property container" journey. Cleared on confirm/cancel.
// `origin` records where the user started (the establishment list or a person view) so we return them
// there afterwards. `toPrisonId` is the resolved receiving prison for a TRANSFERRED outcome.
export interface RemoveContainerJourney {
  prisonerNumber: string
  containerId: string
  origin: 'list' | 'person'
  outcome?: RemovalOutcome
  toPrisonId?: string
}

// Working state for the multi-step "change a property container" journey. Cleared on confirm/cancel.
// `origin` records where the user started (list or person view). `locationChoice` is 'current' (keep the
// existing storage location) or 'new' (pick one via the box picker). For excess property, `storageChoice`
// records whether it is stored off-site at Branston or in a prison location (the current/new choice does not
// apply); undefined for non-excess.
export interface ChangeContainerJourney {
  prisonerNumber: string
  containerId: string
  origin: 'list' | 'person'
  sealNumber?: string
  containerType?: ContainerType
  proposedDisposalDate?: string // ISO yyyy-mm-dd
  locationChoice?: 'current' | 'new'
  storageChoice?: 'branston' | 'internal'
  internalLocationId?: string
  locationName?: string
}

// Working state for the multi-step "combine property containers" journey. Cleared on confirm/cancel.
// The sources are the ticked containers from the person view; the rest describe the new combined
// container. `locationType` is BRANSTON when excess property is stored off-site, otherwise INTERNAL.
// `locationChoice` is whether the new container goes back to one of the sources' prison locations or a new one
// (unset for Branston).
export interface CombineJourney {
  prisonerNumber: string
  sourceContainerIds: string[]
  sealNumber?: string
  containerType?: ContainerType
  proposedDisposalDate?: string // ISO yyyy-mm-dd
  locationChoice?: 'source' | 'new'
  locationType?: 'INTERNAL' | 'BRANSTON'
  internalLocationId?: string
  locationName?: string
}

export declare module 'express-session' {
  // Declare that the session will potentially contain these additional fields
  interface SessionData {
    returnTo: string
    addContainerJourney?: AddContainerJourney
    removeContainerJourney?: RemoveContainerJourney
    combineJourney?: CombineJourney
    changeContainerJourney?: ChangeContainerJourney
    // Where to return to (a "Select a storage location" page) after managing storage locations.
    manageLocationsReturnTo?: string
    // The establishment list's last search and filters, so coming back to it restores what the user was
    // looking at rather than resetting to an unfiltered page 1. Scoped to the prison it was set for, so
    // switching caseload does not inherit another establishment's filters.
    propertyListQuery?: PropertyListQuery
    // The prisoner whose property was opened from the DPS prisoner profile (?returnToService=prisonerProfile), so
    // their person tabs offer a breadcrumb back to the profile. Cleared when the establishment list is opened.
    profileReturnPrisonerNumber?: string
  }
}

export interface PropertyListQuery {
  prisonId: string
  /** The canonical query string, e.g. `q=A1234BC&status=DUE_FOR_RETURN&page=2`. */
  query: string
}

export declare global {
  namespace Express {
    interface User {
      username: string
      token: string
      authSource: string
    }

    interface Request {
      verified?: boolean
      id: string
      logout(done: (err: unknown) => void): void
    }

    interface Locals {
      auditEvent?: Omit<AuditEvent, 'action'>
      user: HmppsUser
      cspNonce: string
      csrfToken: string
      asset_path: string
      applicationName: string
      environmentName: string
      environmentNameColour: string
      appInsightsConnectionString?: string
      appInsightsApplicationName?: string
      buildNumber?: string
      // Set by the prisoner access guards for the route that follows.
      prisonerAccess?: PrisonerAccessContext
    }
  }
}
