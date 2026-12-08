import PrisonerPropertyApiClient from '../data/prisonerPropertyApiClient'
import type {
  Prison,
  AgencyStatus,
  LegacyCleanupJob,
  LegacyCleanupPreview,
  BoxLocation,
  CombineContainersRequest,
  CreateContainerRequest,
  CreatePropertyLocationRequest,
  PrisonerPropertyContainer,
  PrisonerPropertyGroup,
  PrisonerTimelineItem,
  PrisonPropertyListQuery,
  PrisonPropertySummary,
  PropertyEvent,
  PropertyLocationAdmin,
  ReceiveContainerRequest,
  RemoveContainerRequest,
  RestPage,
  UpdateContainerRequest,
  UpdatePropertyLocationRequest,
} from '../data/prisonerPropertyApiTypes'

export default class PrisonerPropertyService {
  constructor(private readonly prisonerPropertyApiClient: PrisonerPropertyApiClient) {}

  getPropertyForPrisoner(prisonerNumber: string, username: string): Promise<PrisonerPropertyContainer[]> {
    return this.prisonerPropertyApiClient.getPropertyForPrisoner(prisonerNumber, username)
  }

  getContainerEvents(id: string, username: string): Promise<PropertyEvent[]> {
    return this.prisonerPropertyApiClient.getContainerEvents(id, username)
  }

  findIncomingContainer(
    prisonerNumber: string,
    prisonId: string,
    sealNumber: string,
    username: string,
  ): Promise<PrisonerPropertyContainer[]> {
    return this.prisonerPropertyApiClient.findIncomingContainer(prisonerNumber, prisonId, sealNumber, username)
  }

  getPrisonerPropertyHistory(prisonerNumber: string, username: string): Promise<PrisonerTimelineItem[]> {
    return this.prisonerPropertyApiClient.getPrisonerPropertyHistory(prisonerNumber, username)
  }

  getPrisonProperty(
    prisonId: string,
    query: PrisonPropertyListQuery,
    username: string,
  ): Promise<RestPage<PrisonerPropertyGroup>> {
    return this.prisonerPropertyApiClient.getPrisonProperty(prisonId, query, username)
  }

  getBoxLocations(
    prisonId: string,
    query: { query?: string; page?: number; size?: number },
    username: string,
  ): Promise<RestPage<BoxLocation>> {
    return this.prisonerPropertyApiClient.getBoxLocations(prisonId, query, username)
  }

  getPrisonPropertySummary(prisonId: string, username: string): Promise<PrisonPropertySummary> {
    return this.prisonerPropertyApiClient.getPrisonPropertySummary(prisonId, username)
  }

  createContainer(body: CreateContainerRequest, username: string): Promise<PrisonerPropertyContainer> {
    return this.prisonerPropertyApiClient.createContainer(body, username)
  }

  removeContainer(id: string, body: RemoveContainerRequest, username: string): Promise<PrisonerPropertyContainer> {
    return this.prisonerPropertyApiClient.removeContainer(id, body, username)
  }

  combineContainers(body: CombineContainersRequest, username: string): Promise<PrisonerPropertyContainer> {
    return this.prisonerPropertyApiClient.combineContainers(body, username)
  }

  updateContainer(id: string, body: UpdateContainerRequest, username: string): Promise<PrisonerPropertyContainer> {
    return this.prisonerPropertyApiClient.updateContainer(id, body, username)
  }

  receiveContainer(id: string, body: ReceiveContainerRequest, username: string): Promise<PrisonerPropertyContainer> {
    return this.prisonerPropertyApiClient.receiveContainer(id, body, username)
  }

  getActivePrisons(username: string): Promise<Prison[]> {
    return this.prisonerPropertyApiClient.getActivePrisons(username)
  }

  getAllAgencies(username: string): Promise<AgencyStatus[]> {
    return this.prisonerPropertyApiClient.getAllAgencies(username)
  }

  setAgencyActive(agencyId: string, active: boolean, username: string): Promise<AgencyStatus> {
    return this.prisonerPropertyApiClient.setAgencyActive(agencyId, active, username)
  }

  previewLegacyCleanup(agencyId: string, username: string): Promise<LegacyCleanupPreview> {
    return this.prisonerPropertyApiClient.previewLegacyCleanup(agencyId, username)
  }

  startLegacyCleanup(agencyId: string, username: string): Promise<LegacyCleanupJob> {
    return this.prisonerPropertyApiClient.startLegacyCleanup(agencyId, username)
  }

  getLegacyCleanupJobs(agencyId: string, username: string): Promise<LegacyCleanupJob[]> {
    return this.prisonerPropertyApiClient.getLegacyCleanupJobs(agencyId, username)
  }

  getLegacyCleanupJob(jobId: string, username: string): Promise<LegacyCleanupJob> {
    return this.prisonerPropertyApiClient.getLegacyCleanupJob(jobId, username)
  }

  getPropertyLocations(prisonId: string, username: string): Promise<PropertyLocationAdmin[]> {
    return this.prisonerPropertyApiClient.getPropertyLocations(prisonId, username)
  }

  createPropertyLocation(
    prisonId: string,
    body: CreatePropertyLocationRequest,
    username: string,
  ): Promise<PropertyLocationAdmin> {
    return this.prisonerPropertyApiClient.createPropertyLocation(prisonId, body, username)
  }

  updatePropertyLocation(
    id: string,
    body: UpdatePropertyLocationRequest,
    username: string,
  ): Promise<PropertyLocationAdmin> {
    return this.prisonerPropertyApiClient.updatePropertyLocation(id, body, username)
  }

  removePropertyLocation(id: string, username: string): Promise<PropertyLocationAdmin> {
    return this.prisonerPropertyApiClient.removePropertyLocation(id, username)
  }
}
