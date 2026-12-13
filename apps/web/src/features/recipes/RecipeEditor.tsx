import type { RecipeInput } from '@family/shared';
import {
  Link,
  useNavigate,
  useParams,
  useSearch,
} from '@tanstack/react-router';
import { useState } from 'react';
import { refusalOf } from '../../api/client';
import { ErrorBox } from '../../components/ErrorBox';
import { useNeedsConnection } from '../../components/NeedsConnection';
import { Spinner } from '../../components/Spinner';
import { useOnline } from '../../lib/use-online';
import { useRecipe, useSaveRecipe } from './queries';
import { type AiReplacement, RecipeForm } from './RecipeForm';
import { RefineSheet } from './RefineSheet';
import { ReviseSheet } from './ReviseSheet';
import { recipeToFormValues } from './recipe-form-values';
import { revisionReplacement, useRefreshRevision } from './revisions';
import './recipes.css';

/**
 * Запис и после към прегледа на рецептата; с `revisionId` — с приетата поправка, а ако рецептата е записана след нея
 * (`409 revision_stale`), нищо не се записва и `onStale` получава поправката.
 */
function useSaveAndView(
  id?: string,
  revisionId?: string,
  onStale?: (revisionId: string) => void,
) {
  const save = useSaveRecipe();
  const navigate = useNavigate();
  return {
    save,
    submit(input: RecipeInput) {
      save.mutate(
        {
          ...(id ? { id } : {}),
          input: revisionId ? { ...input, revisionId } : input,
        },
        {
          onSuccess(recipe) {
            void navigate({ to: '/recipes/$id', params: { id: recipe.id } });
          },
          onError(error) {
            if (revisionId && onStale && refusalOf(error, 'revision_stale')) {
              // Листът казва защо; грешката под формата би го повторила.
              save.reset();
              onStale(revisionId);
            }
          },
        },
      );
    },
  };
}

export function NewRecipeScreen() {
  const { save, submit } = useSaveAndView();
  const navigate = useNavigate();
  return (
    <main className="screen recipes">
      <header className="recipes__header">
        <Link to="/recipes" className="recipes__back recipes__back--block">
          ← Рецепти
        </Link>
        <h1 className="recipes__title">Нова рецепта</h1>
      </header>
      <RecipeForm
        onSubmit={submit}
        isSubmitting={save.isPending}
        submitError={save.error}
        onCancel={() => void navigate({ to: '/recipes' })}
      />
    </main>
  );
}

export interface EditRecipeSearch {
  /** „Поправка чака преглед“: редакцията се отваря с листа на поправката. */
  revise?: true;
}

export function parseEditRecipeSearch(
  search: Record<string, unknown>,
): EditRecipeSearch {
  return search.revise === true || search.revise === 'true'
    ? { revise: true }
    : {};
}

export function EditRecipeScreen() {
  const { id } = useParams({ from: '/recipes/$id/edit' });
  const { revise } = useSearch({ from: '/recipes/$id/edit' });
  const recipe = useRecipe(id);
  /** Приетата поправка във формата: записът я маркира приета. */
  const [acceptedRevision, setAcceptedRevision] = useState<string>();
  const [revising, setRevising] = useState(revise === true);
  /**
   * Поправката, която листът пусна или към която го води „Поправка чака преглед“; `null` — решена тук. Без нея листът
   * продължава отворената поправка на рецептата, ако има такава, иначе иска указание.
   */
  const [revisionId, setRevisionId] = useState<string | null>();
  const refreshRevision = useRefreshRevision();
  // Рецептата е записана след приетата поправка: листът я показва `stale`, без „Приеми“. Приета остава, докато листът
  // не я отхвърли или пусне наново, така че нов запис пак не затрива по-новия.
  const { save, submit } = useSaveAndView(id, acceptedRevision, (stale) => {
    refreshRevision(stale);
    setRevisionId(stale);
    setRevising(true);
  });
  const navigate = useNavigate();
  const [refining, setRefining] = useState(false);
  /** Подобряването, което още чака: затвореният и отворен пак лист продължава него. */
  const [refineId, setRefineId] = useState<string>();
  const [replacement, setReplacement] = useState<AiReplacement>();
  const connection = useNeedsConnection(useOnline(), 'recipe-form__hint');
  return (
    <main className="screen recipes">
      <header className="recipes__header">
        <Link
          to="/recipes/$id"
          params={{ id }}
          className="recipes__back recipes__back--block"
        >
          ← Към рецептата
        </Link>
        <h1 className="recipes__title">Редакция</h1>
      </header>
      {recipe.isPending ? (
        <Spinner />
      ) : recipe.isError ? (
        <ErrorBox error={recipe.error} onRetry={() => void recipe.refetch()} />
      ) : (
        <RecipeForm
          key={recipe.data.id}
          recipeId={recipe.data.id}
          initialValues={recipeToFormValues(recipe.data)}
          onSubmit={submit}
          isSubmitting={save.isPending}
          submitError={save.error}
          onCancel={() => void navigate({ to: '/recipes/$id', params: { id } })}
          aiReplacement={replacement}
          aiActions={
            <div className="recipe-form__ai">
              <button
                type="button"
                className="button button--quiet recipe-form__refine"
                disabled={connection.disabled}
                aria-describedby={connection.describedBy}
                onClick={() => setRefining(true)}
              >
                ✨ Подобри рецептата
              </button>
              <button
                type="button"
                className="button button--quiet recipe-form__refine"
                disabled={connection.disabled}
                aria-describedby={connection.describedBy}
                onClick={() => setRevising(true)}
              >
                ✏️ Поправи с AI
              </button>
              {connection.hint}
            </div>
          }
        />
      )}
      {refining && recipe.data && (
        <RefineSheet
          recipeId={id}
          steps={recipe.data.steps}
          preparation={recipe.data.preparation}
          components={recipe.data.components}
          requestId={refineId}
          onRequested={setRefineId}
          onAccept={(refinement) => {
            setReplacement((current) => ({
              key: (current?.key ?? 0) + 1,
              steps: refinement.steps,
              prepMinutes: refinement.prepMinutes,
              preparation: refinement.preparation,
            }));
            setRefineId(undefined);
            setRefining(false);
          }}
          onClose={(pending) => {
            if (!pending) {
              setRefineId(undefined);
            }
            setRefining(false);
          }}
        />
      )}
      {revising && recipe.data && (
        <ReviseSheet
          recipe={recipe.data}
          target={{ recipeId: id }}
          requestId={
            revisionId === undefined
              ? recipe.data.openRevision?.id
              : (revisionId ?? undefined)
          }
          onRequested={(requested) => {
            setAcceptedRevision(undefined);
            setRevisionId(requested);
          }}
          onAccept={(accepted, revision) => {
            setReplacement((current) => revisionReplacement(revision, current));
            setAcceptedRevision(accepted);
            setRevisionId(null);
            setRevising(false);
          }}
          onRejected={() => {
            setAcceptedRevision(undefined);
            setRevisionId(null);
            setRevising(false);
          }}
          onClose={() => setRevising(false)}
        />
      )}
    </main>
  );
}
