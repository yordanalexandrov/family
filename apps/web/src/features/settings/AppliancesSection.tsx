import type { ListedAppliance, RemovedApplianceResponse } from '@family/shared';
import { useState } from 'react';
import { refusalOf } from '../../api/client';
import { ErrorBox } from '../../components/ErrorBox';
import { Spinner } from '../../components/Spinner';
import { Toast } from '../../components/Toast';
import { errorMessage } from '../../lib/error-message';
import {
  useAddAppliance,
  useAppliances,
  useRemoveAppliance,
} from '../appliances/queries';
import { ApplianceForm } from './ApplianceForm';
import { ApplianceRow } from './ApplianceRow';
import { useInPlace } from './use-in-place';

interface Notice {
  message: string;
  /** Махнатият уред, който „Върни“ добавя отново, и рецептите, които са били за него. */
  removed?: RemovedApplianceResponse;
}

/**
 * „Уреди“ в „Настройки“ (GLOSSARY: Уред): уредите на домакинството, общи за двамата. Включените стигат до
 * „Поискай предложения“; редът се редактира на място, а махането се връща с „Върни“ в toast-а.
 */
export function AppliancesSection() {
  const appliances = useAppliances();
  const restoreAppliance = useAddAppliance();
  const removeAppliance = useRemoveAppliance();
  const addForm = useInPlace();
  const [notice, setNotice] = useState<Notice | null>(null);

  const onError = (error: unknown) =>
    setNotice({ message: errorMessage(error) });

  function remove(appliance: ListedAppliance) {
    removeAppliance.mutate(appliance, {
      onSuccess: (removed) => {
        setNotice({ message: `Махнах ${removed.appliance.name}`, removed });
        // Формата с фокуса вече я няма; без нов фокус екранът остава превъртян далеч под скъсения списък.
        if (document.activeElement === document.body) {
          addForm.openerRef.current?.focus();
        }
      },
      onError,
    });
  }

  const removed = notice?.removed;

  function restore(removed: RemovedApplianceResponse) {
    const { name, description, manual, enabled } = removed.appliance;
    restoreAppliance.mutate(
      { name, description, manual, enabled, recipeIds: removed.recipeIds },
      {
        // Само toast-ът пази махнатото: грешката го носи, за да може „Върни“ да се опита пак.
        onError: (error) =>
          setNotice({ message: errorMessage(error), removed }),
      },
    );
  }

  return (
    <>
      {/* Данните са първи: неуспешно опресняване не маха отворена форма с написаното в нея. */}
      {appliances.data ? (
        <ul className="settings__choices settings__appliances">
          {appliances.data.map((appliance) => (
            <ApplianceRow
              key={appliance.id}
              appliance={appliance}
              onRemove={() => remove(appliance)}
              onError={onError}
            />
          ))}
        </ul>
      ) : appliances.isError ? (
        <ErrorBox
          error={appliances.error}
          onRetry={() => void appliances.refetch()}
        />
      ) : (
        <Spinner />
      )}

      <AddAppliance form={addForm} onError={onError} />

      <p className="settings__hint">
        Включените уреди са предпочитание за „Поискай предложения“. Важат за
        цялото домакинство.
      </p>

      <Toast
        message={notice?.message ?? null}
        onDone={() => setNotice(null)}
        undo={removed ? () => restore(removed) : undefined}
      />
    </>
  );
}

function AddAppliance({
  form,
  onError,
}: {
  form: ReturnType<typeof useInPlace>;
  onError: (error: unknown) => void;
}) {
  const addAppliance = useAddAppliance();

  if (!form.isOpen) {
    return (
      <button
        ref={form.openerRef}
        type="button"
        className="button button--quiet settings__appliance-add"
        onClick={() => {
          addAppliance.reset();
          form.open();
        }}
      >
        Добави уред
      </button>
    );
  }
  return (
    <ApplianceForm
      label="Нов уред"
      saving={addAppliance.isPending}
      saveError={addAppliance.error}
      onSave={(values) =>
        addAppliance.mutate(values, {
          onSuccess: form.close,
          onError: (error) => {
            if (!refusalOf(error, 'appliance_exists')) {
              onError(error);
            }
          },
        })
      }
      onCancel={form.close}
    />
  );
}
