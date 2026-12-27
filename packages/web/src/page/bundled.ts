/** In the files of the app, before everything else of it: what the tag of the page has begun goes on here. */
import { early } from "./early.ts";
import { tagOf } from "./tag.ts";

const left = tagOf()?.left;
if (left) early(left);
