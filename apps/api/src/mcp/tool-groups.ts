import type { ToolGroup } from './tool.js';
import { applianceTools } from './tools/appliances.js';
import { ingredientTools } from './tools/ingredients.js';
import { recipeTools } from './tools/recipes.js';

/** Everything the external chat can do, in the order it reads the instructions. A new group is one more line here. */
export const TOOL_GROUPS: ToolGroup[] = [
  recipeTools,
  ingredientTools,
  applianceTools,
];
