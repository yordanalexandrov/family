import { Field } from '../../components/Field';
import { GrowingTextarea } from '../../components/GrowingTextarea';
import { LineActions } from '../../components/LineActions';
import { Sheet } from '../../components/Sheet';
import { StepPhotoField } from '../step-photos/StepPhotoField';

interface StepSheetProps {
  /** Номерът на стъпката, от 1. */
  number: number;
  count: number;
  text: string;
  photoId: string | undefined;
  /** Грешката на стъпката от последния опит за запис. */
  error?: string | undefined;
  onChange: (text: string) => void;
  /** Нова (вече качена) снимка или `undefined` при „Махни“. */
  onPhotoChange: (photoId: string | undefined) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onRemove: () => void;
  onClose: () => void;
}

/** Лист за една стъпка в `RecipeForm`: текстът, снимката, „По-нагоре“, „По-надолу“ и „Премахни стъпка“. */
export function StepSheet({
  number,
  count,
  text,
  photoId,
  error,
  onChange,
  onPhotoChange,
  onMoveUp,
  onMoveDown,
  onRemove,
  onClose,
}: StepSheetProps) {
  return (
    <Sheet title="Стъпка" onClose={onClose}>
      <Field label={`Стъпка ${number}`} error={error}>
        {(props) => (
          <GrowingTextarea
            {...props}
            className="step-sheet__text"
            value={text}
            onChange={(event) => onChange(event.target.value)}
          />
        )}
      </Field>
      <StepPhotoField
        number={number}
        photoId={photoId}
        onChange={onPhotoChange}
      />
      <LineActions
        number={number}
        count={count}
        removeLabel="Премахни стъпка"
        onMoveUp={onMoveUp}
        onMoveDown={onMoveDown}
        onRemove={onRemove}
      />
    </Sheet>
  );
}
