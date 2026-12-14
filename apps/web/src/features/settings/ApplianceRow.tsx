import type { ListedAppliance, UpdateAppliance } from '@family/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { refusalOf } from '../../api/client';
import { formatRecipes } from '../../lib/format';
import { useSwitchAppliance, useUpdateAppliance } from '../appliances/queries';
import { ApplianceForm, type ApplianceValues } from './ApplianceForm';
import { useInPlace } from './use-in-place';

/** Само промененото спрямо отворената форма: промяна на друго поле междувременно (напр. от външния чат) остава. */
function changesOf(
  before: ApplianceValues,
  after: ApplianceValues,
): UpdateAppliance {
  return {
    ...(after.name !== before.name && { name: after.name }),
    ...(after.description !== before.description && {
      description: after.description,
    }),
    ...(after.manual !== before.manual && { manual: after.manual }),
  };
}

/** Ред в „Уреди“: ключът включва и изключва, а докосването на текста отваря редакцията на място. */
export function ApplianceRow({
  appliance,
  onRemove,
  onError,
}: {
  appliance: ListedAppliance;
  onRemove: () => void;
  onError: (error: unknown) => void;
}) {
  const id = useId();
  const switchAppliance = useSwitchAppliance();
  const form = useInPlace();

  if (form.isOpen) {
    return (
      <li>
        <ApplianceEditor
          appliance={appliance}
          onClose={form.close}
          onRemove={onRemove}
          onError={onError}
        />
      </li>
    );
  }

  const descriptionId = appliance.description ? `${id}-description` : undefined;
  const manualId = appliance.manual ? `${id}-manual` : undefined;
  return (
    <li className="settings__appliance">
      <button
        ref={form.openerRef}
        type="button"
        className="settings__appliance-edit"
        aria-label={`Редактирай ${appliance.name}`}
        aria-describedby={
          [descriptionId, manualId].filter(Boolean).join(' ') || undefined
        }
        onClick={form.open}
      >
        <span className="settings__choice-label">{appliance.name}</span>
        {descriptionId && (
          <span id={descriptionId} className="settings__choice-description">
            {appliance.description}
          </span>
        )}
        {manualId && (
          <span id={manualId} className="settings__choice-description">
            📖 Упътване
          </span>
        )}
      </button>
      <label className="settings__switch settings__appliance-switch">
        <input
          type="checkbox"
          role="switch"
          aria-label={appliance.name}
          aria-describedby={descriptionId}
          checked={appliance.enabled}
          aria-checked={appliance.enabled}
          onChange={(event) =>
            switchAppliance.mutate(
              { id: appliance.id, enabled: event.target.checked },
              { onError },
            )
          }
        />
      </label>
    </li>
  );
}

function ApplianceEditor({
  appliance,
  onClose,
  onRemove,
  onError,
}: {
  appliance: ListedAppliance;
  onClose: () => void;
  onRemove: () => void;
  onError: (error: unknown) => void;
}) {
  // Уредът, както е бил при отварянето: формата и промененото са спрямо него, дори списъкът да се опресни.
  const [opened] = useState(appliance);
  const updateAppliance = useUpdateAppliance();
  const warning = useInPlace();

  function save(values: ApplianceValues) {
    const change = changesOf(opened, values);
    if (Object.keys(change).length === 0) {
      onClose();
      return;
    }
    updateAppliance.mutate(
      { id: appliance.id, change },
      {
        onSuccess: onClose,
        onError: (error) => {
          if (!refusalOf(error, 'appliance_exists')) {
            onError(error);
          }
        },
      },
    );
  }

  return (
    <ApplianceForm
      label={opened.name}
      initial={opened}
      saving={updateAppliance.isPending}
      saveError={updateAppliance.error}
      onSave={save}
      onCancel={onClose}
    >
      {warning.isOpen ? (
        <RemoveWarning
          appliance={appliance}
          onConfirm={onRemove}
          onCancel={warning.close}
        />
      ) : (
        <button
          ref={warning.openerRef}
          type="button"
          className="button button--quiet settings__appliance-remove"
          disabled={updateAppliance.isPending}
          onClick={appliance.recipeCount > 0 ? warning.open : onRemove}
        >
          Махни уреда
        </button>
      )}
    </ApplianceForm>
  );
}

/** Колко рецепти остават без уреда; за включен подсеща, че може и само да се изключи. */
function RemoveWarning({
  appliance,
  onConfirm,
  onCancel,
}: {
  appliance: ListedAppliance;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const textId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);
  const { recipeCount } = appliance;

  return (
    <div
      className="settings__appliance-warning"
      role="alertdialog"
      aria-label={`Махане на ${appliance.name}`}
      aria-describedby={textId}
    >
      <p id={textId}>
        {formatRecipes(recipeCount)} {recipeCount === 1 ? 'остава' : 'остават'}{' '}
        без уред.
        {appliance.enabled &&
          ' Ако само не го ползваш сега, можеш да го изключиш, без да го махаш.'}
      </p>
      <div className="settings__actions">
        <button
          type="button"
          className="button settings__appliance-danger"
          onClick={onConfirm}
        >
          Махни
        </button>
        <button
          ref={cancelRef}
          type="button"
          className="button button--quiet"
          onClick={onCancel}
        >
          Откажи
        </button>
      </div>
    </div>
  );
}
