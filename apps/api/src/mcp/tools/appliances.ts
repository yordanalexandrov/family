import { createApplianceSchema } from '@family/shared';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import {
  addAppliance,
  changeAppliance,
  getApplianceByName,
  getAppliances,
  removeAppliance,
} from '../../services/appliances.js';
import { ConflictError, NotFoundError } from '../../services/errors.js';
import { defineTool, READ_ONLY, type ToolGroup, WRITES } from '../tool.js';

const { name: applianceName, enabled: applianceEnabled } =
  createApplianceSchema.shape;

const applianceId = z.uuid().describe('id от list_appliances');

/** Runs a write to one appliance; when there is none, the refusal says where the ids are. */
async function withKnownId<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw new NotFoundError(
        'Няма уред с това id. Вземи уредите с list_appliances и подай id оттам.',
      );
    }
    throw error;
  }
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
      { appliance: existing },
    );
  }
}

/** GLOSSARY: Уред. */
export const applianceTools: ToolGroup = {
  topic: 'Уреди',
  instructions: `Уредите са специалната техника вкъщи. Рецепта се пише само за включен уред (\`enabled: true\`); изключеният е записан, но сега не се ползва.

Името е „вид (модел) — какво може / ограничение“, напр. „мултикукър (Ninja OL750) — готвене под налягане, на пара“; моделът и останалото са по избор. Фурната, котлонът и обикновените съдове не са уреди.

Преди изтриване и преименуване назови уреда (при преименуване и новото име) и изчакай „да“. Добавяй, включвай и изключвай без въпрос.`,
  tools: [
    defineTool({
      name: 'list_appliances',
      title: 'Уреди',
      description:
        'Всички уреди на семейството: id, име („вид (модел) — какво може / ограничение“) и дали е включен (`enabled`).',
      input: z.strictObject({}),
      annotations: READ_ONLY,
      run: async ({ db }) => ({ appliances: await getAppliances(db) }),
    }),
    defineTool({
      name: 'add_appliance',
      title: 'Добавяне на уред',
      description:
        'Добавя уред и го връща. Име, което вече го има (без значение от главни и малки букви), се отказва със съществуващия уред.',
      input: z.strictObject({
        name: applianceName.describe(
          '„вид (модел) — какво може / ограничение“',
        ),
        enabled: applianceEnabled.describe('Дали се ползва сега'),
      }),
      annotations: WRITES,
      run: async ({ db, about }, input) => {
        const appliance = await withFreeName(db, input.name, () =>
          addAppliance(db, input),
        );
        about({ applianceId: appliance.id });
        return { appliance };
      },
    }),
    defineTool({
      name: 'update_appliance',
      title: 'Промяна на уред',
      description:
        'Включва, изключва или преименува уред; сменя само подадените полета. Новото име влиза и в рецептите за уреда, и в архивираните; `renamedInRecipes` е броят им. Име на друг уред се отказва.',
      input: z
        .strictObject({
          applianceId,
          name: applianceName
            .optional()
            .describe(
              'Цялото ново име, с това от старото, което остава вярно: „вид (модел) — какво може / ограничение“',
            ),
          enabled: z.boolean().optional().describe('Дали се ползва сега'),
        })
        .refine(
          ({ name, enabled }) => name !== undefined || enabled !== undefined,
          'Подай `name`, `enabled` или и двете.',
        ),
      annotations: WRITES,
      run: ({ db, about }, { applianceId, ...change }) => {
        about({ applianceId });
        const write = () =>
          withKnownId(() => changeAppliance(db, applianceId, change));
        return change.name === undefined
          ? write()
          : withFreeName(db, change.name, write);
      },
    }),
    defineTool({
      name: 'delete_appliance',
      title: 'Изтриване на уред',
      description:
        'Изтрива уред и го връща в `deleted`. Рецептите за него остават и пазят името му като текст. За уред, който само не се ползва сега, го изключи с update_appliance.',
      input: z.strictObject({ applianceId }),
      annotations: { ...WRITES, destructiveHint: true },
      run: async ({ db, about }, { applianceId }) => {
        about({ applianceId });
        return {
          deleted: await withKnownId(() => removeAppliance(db, applianceId)),
        };
      },
    }),
  ],
};
