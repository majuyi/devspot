import { toOpportunityDto as dto, type OpportunityRow } from "@devspot/db";
import type { OpportunityDto } from "@devspot/schema";
import { siteUrl } from "./site";

export {
  NotPublic,
  OPEN,
  type OpportunityRow,
  PUBLIC,
  withOrganization,
} from "@devspot/db";

/** The shared mapper (`@devspot/db`) with this deployment's origin. One argument, for `.map`. */
export const toOpportunityDto = (row: OpportunityRow): OpportunityDto => dto(row, siteUrl());
