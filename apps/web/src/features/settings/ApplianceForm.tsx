import {
  APPLIANCE_DESCRIPTION_MAX,
  APPLIANCE_MANUAL_MAX,
  APPLIANCE_NAME_MAX,
  type Appliance,
} from '@family/shared';
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { refusalOf } from '../../api/client';
import { Field } from '../../components/Field';
import { GrowingTextarea } from '../../components/GrowingTextarea';

/** Написаното във формата. */
export type ApplianceValues = Pick<
  Appliance,
  'name' | 'description' | 'manual'
>;

/** Заетото име: формата показва грешката под полето. */
function isNameTaken(error: unknown): error is Error {
  return refusalOf(error, 'appliance_exists') !== null;
}

/** `onError` на записа от формата: всяка грешка освен заетото име, което тя показва сама. */
export function unlessNameTaken(
  onError: (error: unknown) => void,
): (error: unknown) => void {
  return (error) => {
    if (!isNameTaken(error)) {
      onError(error);
    }
  };
}

type Errors = Partial<Record<keyof ApplianceValues, string>>;

function tooLong(text: string, max: number): string | undefined {
  return text.length > max
    ? `До ${max} знака, сега са ${text.length}`
    : undefined;
}

/** Грешките по полета; празният обект е готова за запис форма. */
function validate(values: ApplianceValues): Errors {
  const name = values.name
    ? tooLong(values.name, APPLIANCE_NAME_MAX)
    : 'Въведи име';
  const description = tooLong(
    values.description ?? '',
    APPLIANCE_DESCRIPTION_MAX,
  );
  const manual = tooLong(values.manual ?? '', APPLIANCE_MANUAL_MAX);
  return {
    ...(name && { name }),
    ...(description && { description }),
    ...(manual && { manual }),
  };
}

/**
 * Формата на уред в „Настройки“ → „Уреди“, за нов (`initial` липсва) и за редакция на място. Заетото име от
 * `saveError` е под полето; всяка друга грешка показва извикващият ({@link unlessNameTaken}).
 */
export function ApplianceForm({
  label,
  initial,
  saving,
  saveError,
  onSave,
  onCancel,
  children,
}: {
  /** Името на формата за екранния четец. */
  label: string;
  initial?: ApplianceValues;
  saving: boolean;
  saveError: unknown;
  onSave: (values: ApplianceValues) => void;
  onCancel: () => void;
  /** Под бутоните: „Махни уреда“. */
  children?: ReactNode;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [manual, setManual] = useState(initial?.manual ?? '');
  const [errors, setErrors] = useState<Errors>({});
  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // Новият уред започва с името. Редакцията взима фокуса без поле: на телефона клавиатурата не закрива упътването.
  const isNew = initial === undefined;
  useEffect(() => {
    (isNew ? nameRef : formRef).current?.focus({ preventScroll: !isNew });
  }, [isNew]);

  useEffect(() => {
    if (isNameTaken(saveError)) {
      setErrors({ name: saveError.message });
      nameRef.current?.focus();
    }
  }, [saveError]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) {
      return;
    }
    const values: ApplianceValues = {
      name: name.trim(),
      description: description.trim() || null,
      manual: manual.trim() || null,
    };
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length === 0) {
      onSave(values);
    }
  }

  function clearError(field: keyof ApplianceValues) {
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  return (
    <form
      ref={formRef}
      className="settings__appliance-form"
      aria-label={label}
      tabIndex={-1}
      noValidate
      onSubmit={submit}
    >
      <Field label="Име" error={errors.name}>
        {(props) => (
          <input
            {...props}
            ref={nameRef}
            className="field__input"
            autoComplete="off"
            placeholder="напр. хлебопекарна"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              clearError('name');
            }}
          />
        )}
      </Field>
      <Field label="Описание (по избор)" error={errors.description}>
        {(props) => (
          <GrowingTextarea
            {...props}
            placeholder="модел, какво може, ограничения"
            value={description}
            onChange={(event) => {
              setDescription(event.target.value);
              clearError('description');
            }}
          />
        )}
      </Field>
      <Field label="Упътване (по избор)" error={errors.manual}>
        {(props) => (
          <GrowingTextarea
            {...props}
            className="settings__appliance-manual"
            placeholder="функции, настройки, нива, времена"
            value={manual}
            onChange={(event) => {
              setManual(event.target.value);
              clearError('manual');
            }}
          />
        )}
      </Field>
      <div className="settings__actions">
        <button type="submit" className="button" disabled={saving}>
          Запази
        </button>
        <button
          type="button"
          className="button button--quiet"
          onClick={onCancel}
        >
          Откажи
        </button>
      </div>
      {children}
    </form>
  );
}
