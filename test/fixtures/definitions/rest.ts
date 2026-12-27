import catalog from "../../../definitions/catalog/acme.ts";
import * as dashboards from "../../../definitions/dashboards/acme.ts";
import parcelo from "../../../definitions/pages/parcelo.ts";
import paynest from "../../../definitions/pages/paynest.ts";
import tallio from "../../../definitions/pages/tallio.ts";
import { people } from "../../../definitions/people/identity.ts";
import * as platform from "../../../definitions/renderers/platform.ts";
import * as providers from "../../../definitions/renderers/providers.ts";
import { blockedCustomers } from "../../../definitions/tools/acme.ts";

/** What a folder of the first version still says there, for want of a new form: that of the demo. The other files here are what it said before. */
export const rest = [catalog, people, blockedCustomers, parcelo, paynest, tallio, ...[dashboards, platform, providers].flatMap((each) => Object.values(each))];
