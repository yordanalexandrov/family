import { type Appliance, createApplianceSchema } from '@family/shared';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import {
  addAppliance,
  changeAppliance,
  getAppliance,
  getApplianceByName,
  getAppliances,
  removeAppliance,
} from '../../services/appliances.js';
import { ConflictError } from '../../services/errors.js';
import { withKnownId } from '../known-id.js';
import { defineTool, READ_ONLY, type ToolGroup, WRITES } from '../tool.js';

const {
  name: applianceName,
  description: applianceDescription,
  manual: applianceManual,
  enabled: applianceEnabled,
} = createApplianceSchema.shape;

const NAME =
  'Кратко име на вида, без модел и възможности: „мултикукър“, „вакуум машина“.';

const DESCRIPTION =
  'Модел, какво може и ограничения, напр. „Ninja OL750; готвене под налягане, на пара“.';

const MANUAL =
  'Упътване: кратък синтез от книжката на точния модел с функциите (с името им на уреда), настройките, нивата и ориентировъчните времена, напр. „риба: Bake, 180–200 °C, 10–15 мин“. На български, в °C, обикновен текст с нови редове, без Markdown, до 4000 знака. Каквото не намериш в книжката, не измисляй, а кажи на човека, че липсва.';

const applianceId = z.uuid().describe('id от list_appliances');

/** An appliance without the text of its manual, which only `get_appliance` and the answer of a write carry. */
function withoutManual<T extends Appliance>({ manual, ...appliance }: T) {
  return { ...appliance, hasManual: manual !== null };
}

/** What is done with one appliance; when there is none, the refusal says where the ids are. */
function knownAppliance<T>(result: Promise<T>): Promise<T> {
  return withKnownId(
    result,
    'Няма уред с това id. Вземи уредите с list_appliances и подай id оттам.',
  );
}

/** Runs a write of `name`; when the household has it already, the refusal names that appliance. */
async function withFreeName<T>(
  db: Db,
  name: string,
  write: () => Promise<T>,
): Promise<T> {
  try {
    return await write();
  } catch (error) {
    const existing =
      error instanceof ConflictError && (await getApplianceByName(db, name));
    if (!existing) {
      throw error;
    }
    throw new ConflictError(
      `Вече има уред „${existing.name}“, ${existing.enabled ? 'включен' : 'изключен'}. Нищо не е записано. Избери друго име или промени съществуващия с update_appliance.`,
      { appliance: withoutManual(existing) },
    );
  }
}

/** GLOSSARY: Уред. */
export const applianceTools: ToolGroup = {
  topic: 'Уреди',
  instructions: `Специалните кухненски уреди вкъщи. Рецепта се пише само за включен уред (\`enabled: true\`) и според описанието и упътването му (\`get_appliance\`).

Името е кратко („мултикукър“), моделът, какво може и ограниченията са в \`description\`. Фурната, котлонът и обикновените съдове не са уреди.

Преди изтриване назови уреда и колко рецепти остават без него и изчакай „да“. Преди замяна на упътване покажи разликата и чакай „да“. Добавяй, преименувай, включвай и изключвай без въпрос.`,
  tools: [
    defineTool({
      name: 'list_appliances',
      title: 'Уреди',
      description:
        'Всички уреди на семейството: id, име, описание (`description`: модел, какво може, ограничения; null, ако няма), дали е включен (`enabled`), дали има упътване (`hasManual`; текста му дава get_appliance) и колко рецепти са за него, с архивираните (`recipeCount`).',
      input: z.strictObject({}),
      annotations: READ_ONLY,
      run: async ({ db }) => ({
        appliances: (await getAppliances(db)).map(withoutManual),
      }),
    }),
    defineTool({
      name: 'get_appliance',
      title: 'Уред с упътването',
      description:
        'Целият уред с упътването му (`manual`: функции, настройки, нива и времена; null, ако няма) и колко рецепти са за него, с архивираните (`recipeCount`). Прочети го, преди да пишеш рецепта за уреда и преди да променяш упътването.',
      input: z.strictObject({ applianceId }),
      annotations: READ_ONLY,
      run: async ({ db, about }, { applianceId }) => {
        about({ applianceId });
        return {
          appliance: await knownAppliance(getAppliance(db, applianceId)),
        };
      },
    }),
    defineTool({
      name: 'add_appliance',
      title: 'Добавяне на уред',
      description:
        'Добавя уред и го връща. Име, което вече го има (без значение от главни и малки букви), се отказва със съществуващия уред. Упътването първо покажи на човека и го подай, когато каже „запиши го“.',
      input: z.strictObject({
        name: applianceName.describe(NAME),
        description: applianceDescription.describe(DESCRIPTION),
        manual: applianceManual.describe(MANUAL),
        enabled: applianceEnabled.describe('Дали се ползва сега'),
      }),
      annotations: WRITES,
      run: async ({ db, about }, input) => {
        const appliance = await withFreeName(db, input.name, () =>
          addAppliance(db, { ...input, recipeIds: [] }),
        );
        about({ applianceId: appliance.id });
        return { appliance };
      },
    }),
    defineTool({
      name: 'update_appliance',
      title: 'Промяна на уред',
      description: `Преименува уред, сменя описанието или упътването му, включва го или го изключва; сменя само подадените полета. Връща уреда и предишния, със старото упътване (\`previous\`). Новото име се вижда и в рецептите за уреда. Име на друг уред се отказва.

- Първо упътване: покажи го на човека и го запиши, когато каже „запиши го“.
- Преди замяна или махане на записано упътване го прочети с get_appliance, покажи накратко разликата (старо → ново) и изчакай „да“.`,
      input: z
        .strictObject({
          applianceId,
          name: applianceName.optional().describe(NAME),
          description: applianceDescription.describe(
            `${DESCRIPTION} Целият нов текст, с това от стария, което остава вярно; null го маха.`,
          ),
          manual: applianceManual.describe(
            `${MANUAL} Винаги целият нов текст, с това от стария, което остава вярно; null го маха.`,
          ),
          enabled: z.boolean().optional().describe('Дали се ползва сега'),
        })
        .refine(
          ({ name, description, manual, enabled }) =>
            name !== undefined ||
            description !== undefined ||
            manual !== undefined ||
            enabled !== undefined,
          'Подай поне едно от `name`, `description`, `manual` и `enabled`.',
        ),
      annotations: WRITES,
      run: async ({ db, about }, { applianceId, ...change }) => {
        about({ applianceId });
        const write = () =>
          knownAppliance(changeAppliance(db, applianceId, change));
        return change.name === undefined
          ? write()
          : withFreeName(db, change.name, write);
      },
    }),
    defineTool({
      name: 'delete_appliance',
      title: 'Изтриване на уред',
      description:
        'Изтрива уред и го връща в `deleted`. Рецептите за него (`recipeCount`, с архивираните) остават, но без уред. За уред, който само не се ползва сега, го изключи с update_appliance.',
      input: z.strictObject({ applianceId }),
      annotations: { ...WRITES, destructiveHint: true },
      run: async ({ db, about }, { applianceId }) => {
        about({ applianceId });
        const { appliance, recipeIds } = await knownAppliance(
          removeAppliance(db, applianceId),
        );
        return { deleted: { ...appliance, recipeCount: recipeIds.length } };
      },
    }),
  ],
};
