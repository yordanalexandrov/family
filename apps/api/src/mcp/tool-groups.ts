import type { ToolGroup } from './tool.js';
import { applianceTools } from './tools/appliances.js';
import { ingredientTools } from './tools/ingredients.js';

/** Everything the external chat can do, in the order it reads the instructions. A new group is one more line here. */
export const TOOL_GROUPS: ToolGroup[] = [ingredientTools, applianceTools];
