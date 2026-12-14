import {
  type AnyRecipeSuggestion,
  type Ingredient,
  normalizeIngredientName,
} from '@family/shared';
import { useQueries } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { type SetStateAction, useState } from 'react';
import { ActionBar } from '../../components/ActionBar';
import { ErrorBox } from '../../components/ErrorBox';
import { useNeedsConnection } from '../../components/NeedsConnection';
import { Spinner } from '../../components/Spinner';
import { useOnline } from '../../lib/use-online';
import { useAppliances } from '../appliances/queries';
import { ApplianceBadge } from '../recipes/ApplianceBadge';
import { ingredientSearchQuery, useRecipes } from '../recipes/queries';
import { type AiReplacement, RecipeForm } from '../recipes/RecipeForm';
import { RecipeSource, SourcePhotoThumbnails } from '../recipes/RecipeSource';
import { ReviseSheet } from '../recipes/ReviseSheet';
import {
  linkNewProduct,
  type RecipeFormValues,
  toRevisableRecipe,
} from '../recipes/recipe-form-values';
import {
  type RevisionBase,
  type RevisionTarget,
  revisionBaseOf,
  revisionReplacement,
} from '../recipes/revisions';
import { DuplicateWarning } from './DuplicateWarning';
import { ImportParts, showPart } from './ImportParts';
import { mergePart, unmergePart } from './merge-part';
import {
  checkPart,
  choosePart,
  editPart,
  initialParts,
  linkLimitText,
  type PartChoice,
  type PartEdit,
  type PartReview,
  partBlocker,
  partDecisions,
  partReviews,
  partsAfterRevision,
  sameTitleRecipe,
} from './part-review';
import {
  useApproveSuggestion,
  useRejectSuggestion,
  useRestoreSuggestion,
  useSuggestionRequest,
} from './queries';
import type { RequestSearch } from './request-search';
import {
  importToFormValues,
  suggestionToFormValues,
} from './suggestion-form-values';
import '../recipes/recipes.css';
import './suggestions.css';

const ROUTE = '/recipes/suggest/$requestId/$suggestionId';

/** `/recipes/suggest/:requestId/:suggestionId`: преглед, редакция и одобрение на едно предложение. */
export function SuggestionReview() {
  const { requestId, suggestionId } = useParams({ from: ROUTE });
  const detail = useSuggestionRequest(requestId);
  const navigate = useNavigate();
  const suggestion = detail.data?.suggestions.find(
    (s) => s.id === suggestionId,
  );

  function backToRequest(search: RequestSearch = {}) {
    void navigate({
      to: '/recipes/suggest/$requestId',
      params: { requestId },
      search,
    });
  }

  return (
    <main className="screen recipes">
      <header className="recipes__header">
        <Link
          to="/recipes/suggest/$requestId"
          params={{ requestId }}
          className="recipes__back recipes__back--block"
        >
          ← Предложения
        </Link>
        <h1 className="recipes__title">
          {suggestion ? suggestion.payload.title : 'Предложение'}
        </h1>
      </header>
      {detail.isPending ? (
        <Spinner />
      ) : detail.isError ? (
        <ErrorBox error={detail.error} onRetry={() => void detail.refetch()} />
      ) : !suggestion ? (
        <p className="recipes__empty">Няма такова предложение.</p>
      ) : suggestion.status !== 'proposed' ? (
        <Decided suggestion={suggestion} />
      ) : (
        <ReviewSuggestion
          // Изборът в прегледа (уред, „… въпреки това“) е за това предложение.
          key={suggestion.id}
          suggestion={suggestion}
          // Обратно към заявката: там са и другите предложения; toast-ът дава „Върни“ или „Отвори“ (към рецептата).
          onApproved={(recipeId) => backToRequest({ approved: recipeId })}
          onRejected={() => backToRequest({ rejected: suggestionId })}
          onCancel={() => backToRequest()}
        />
      )}
    </main>
  );
}

/**
 * Решено предложение (от заявка или от внасяне): какво е решено и връзка към рецептата; отхвърленото има „Върни“ —
 * пак е предложение и прегледът се връща на мястото си.
 */
export function Decided({ suggestion }: { suggestion: AnyRecipeSuggestion }) {
  const restore = useRestoreSuggestion();
  return (
    <div className="recipes__empty">
      <p>
        {suggestion.status === 'approved'
          ? 'Предложението е одобрено.'
          : 'Предложението е отхвърлено.'}
      </p>
      {suggestion.recipeId && (
        <Link
          to="/recipes/$id"
          params={{ id: suggestion.recipeId }}
          className="button"
        >
          Към рецептата
        </Link>
      )}
      {suggestion.status === 'rejected' && (
        <button
          type="button"
          className="button"
          disabled={restore.isPending}
          onClick={() => restore.mutate(suggestion.id)}
        >
          Върни
        </button>
      )}
      {restore.isError && <ErrorBox error={restore.error} />}
    </div>
  );
}

/**
 * Продуктите на предложение от `recipe.suggest`, които агентът смята за познати, по име от регистъра (точно
 * съвпадение на каноничното име). Търсенето връща точното съвпадение първо, така че лимитът от 50 реда не го изрязва.
 * Предложението от внасяне идва със свързани продукти и не търси нищо.
 */
function useResolvedIngredients(suggestion: AnyRecipeSuggestion) {
  const names =
    suggestion.origin === 'suggest'
      ? [
          ...new Set(
            suggestion.payload.ingredients
              .filter((line) => !line.isNew)
              .map((line) => line.name),
          ),
        ]
      : [];
  return useQueries({
    queries: names.map((name) => ingredientSearchQuery(name)),
    combine(results) {
      const resolved = new Map<string, Ingredient>();
      names.forEach((name, index) => {
        const canonical = normalizeIngredientName(name);
        const match = results[index]?.data?.find((i) => i.name === canonical);
        if (match) {
          resolved.set(name, match);
        }
      });
      return {
        // Неуспешно търсене не спира прегледа: редът просто остава за свързване.
        isPending: results.some((result) => result.isPending),
        resolved,
      };
    },
  });
}

/**
 * Уредът на предложението (GLOSSARY: Уред) с името му от „Настройки“, и изключен; `undefined`, ако вече го няма.
 * Неуспешно четене на уредите не спира прегледа: остава името от предложението, а api-то го проверява.
 */
function useSuggestedAppliance(suggestion: AnyRecipeSuggestion) {
  const appliances = useAppliances();
  const name =
    suggestion.origin === 'suggest' ? suggestion.payload.appliance : undefined;
  return {
    isPending: name !== undefined && appliances.isFetching,
    appliance:
      name === undefined || appliances.data === undefined
        ? name
        : appliances.data.find(
            (a) => a.name.toLowerCase() === name.toLowerCase(),
          )?.name,
  };
}

interface ReviewSuggestionProps {
  suggestion: AnyRecipeSuggestion;
  /** Внасяне: продуктите от регистъра, с които са свързани редовете му и тези на отделените му части. */
  linked?: readonly Ingredient[];
  /** Внасяне: линкът към източника от заявката (предложението от `recipe.suggest` носи своя). */
  sourceUrl?: string | undefined;
  /** Внасяне от текст: поставеният текст, който „Отвори източника“ показва в лист (GLOSSARY: Източник на рецепта). */
  sourceText?: string | undefined;
  /** Внасяне от снимка: id-тата на снимките му, поред (GLOSSARY: Източник на рецепта). */
  sourcePhotos?: readonly string[] | undefined;
  onApproved: (recipeId: string) => void;
  onRejected: () => void;
  /** „Откажи“: излиза от прегледа, без решение. */
  onCancel: () => void;
}

/**
 * Преглед, редакция и одобрение на едно предложение за рецепта, от заявка за предложения или от внасяне. На мястото на
 * „защо“ при внасянето са допусканията на агента; новите продукти се свързват или създават в листа на реда, преди „Одобри“.
 * „✏️ Поправи с AI“ поправя рецептата от формата, както е сега; „Приеми“ я сменя, а „Одобри“ маркира поправката приета.
 * Отделените части на внасянето са под формата (`ImportParts`), всяка с избор и свои полета; „Одобри“ праща решение за
 * всяка, а непълна част или твърде много свързани рецепти го спират. Част с „Остави в рецептата“ се влива във формата на
 * основната (`mergePart`) и излиза оттам при друг избор, докато поправка с AI не е сменила редовете.
 */
export function ReviewSuggestion({
  suggestion,
  linked = [],
  sourceUrl,
  sourceText,
  sourcePhotos,
  onApproved,
  onRejected,
  onCancel,
}: ReviewSuggestionProps) {
  const { isPending, resolved } = useResolvedIngredients(suggestion);
  const suggested = useSuggestedAppliance(suggestion);
  const approve = useApproveSuggestion();
  const reject = useRejectSuggestion();
  const imported = suggestion.origin === 'import';
  const note = imported
    ? suggestion.payload.assumptions
    : suggestion.payload.why;
  const source = imported ? sourceUrl : suggestion.payload.sourceUrl;
  const text = imported ? sourceText : undefined;
  const photos = (imported && sourcePhotos) || [];
  const hasPhotos = photos.length > 0;
  /** Полетата на основната; `undefined`, докато продуктите и уредът на предложението се търсят. */
  const [values, setValues] = useState<RecipeFormValues>();
  if (values === undefined && !isPending && !suggested.isPending) {
    setValues(
      suggestion.origin === 'import'
        ? importToFormValues(suggestion.payload, linked, sourceUrl)
        : suggestionToFormValues(
            { ...suggestion.payload, appliance: suggested.appliance },
            resolved,
          ),
    );
  }
  const changeValues = (next: SetStateAction<RecipeFormValues>) =>
    setValues(
      (current) =>
        current && (typeof next === 'function' ? next(current) : next),
    );
  const [partStates, setPartStates] = useState(() =>
    suggestion.origin === 'import' ? initialParts(suggestion, linked) : [],
  );
  const parts = partReviews(
    partStates,
    suggestion.origin === 'import' ? suggestion.partDuplicates : undefined,
  );
  /** Защо частта не може да остане в рецептата, с полетата, както са сега; `undefined`, ако може. */
  const mergeProblem = (part: PartReview) => {
    const result = values && mergePart(values, part);
    return result && !result.ok ? result.reason : undefined;
  };
  /** „Остави в рецептата“ влива частта в основната, а друг избор за слята част я вади оттам. */
  const onChoosePart = (id: string, next: PartChoice) => {
    const part = parts.find((candidate) => candidate.id === id);
    if (!values || !part) {
      return;
    }
    if (next.choice === 'merged') {
      const result = mergePart(values, part);
      if (!result.ok) {
        return;
      }
      setValues(result.values);
    } else if (part.choice === 'merged') {
      setValues(unmergePart(values, id));
    }
    setPartStates((current) =>
      current.map((state) =>
        state.id === id ? choosePart(state, part, next) : state,
      ),
    );
  };
  const onEditPart = (shown: PartReview, change: PartEdit) =>
    setPartStates((current) =>
      current.map((state) =>
        state.id === shown.id ? editPart(state, shown, change) : state,
      ),
    );
  /** „Одобри“ е спряно от част: оттук нататък прегледът показва какво липсва, докато не се оправи. */
  const [attempted, setAttempted] = useState(false);
  /** Новите продукти, вече свързани в прегледа, по предложеното име: поправка, която ги връща, не ги иска пак. */
  const [linkedProducts, setLinkedProducts] = useState<
    ReadonlyMap<string, Ingredient>
  >(new Map());
  /** Нов продукт, създаден или свързан в основната или в част, се свързва във всички форми на прегледа. */
  const linkProduct = (name: string, ingredient: Ingredient) => {
    setLinkedProducts((current) => new Map(current).set(name, ingredient));
    const link = (form: RecipeFormValues) => ({
      ...form,
      ingredients: linkNewProduct(form.ingredients, name, ingredient),
    });
    changeValues(link);
    setPartStates((current) =>
      current.map((part) => ({
        ...part,
        values: link(part.values),
      })),
    );
  };
  // Значката следва избора в „Уред“ във формата; до нея е уредът на предложението.
  const appliance = imported
    ? undefined
    : values
      ? values.appliance || undefined
      : suggestion.payload.appliance;
  const navigate = useNavigate();
  // Като при линк, който вече е в регистъра: „Отвори“, докато човекът не избере „… въпреки това“ за тази рецепта.
  const title = values?.title ?? suggestion.payload.title;
  const registry = useRecipes({});
  const [importedAnyway, setImportedAnyway] = useState<string>();
  const sameTitle = sameTitleRecipe(
    title,
    {
      title: suggestion.payload.title,
      duplicateOf: suggestion.duplicateOf,
    },
    registry.data,
  );
  const duplicate = sameTitle?.id === importedAnyway ? undefined : sameTitle;
  const checkedParts = parts.map((part) => checkPart(part, registry.data));
  const blockers = checkedParts.flatMap((part) => partBlocker(part) ?? []);
  const limitText = linkLimitText(values?.linkedRecipes ?? [], parts);
  if (limitText) {
    blockers.push(limitText);
  }
  const connection = useNeedsConnection(useOnline(), 'recipe-form__hint');
  const [revising, setRevising] = useState(false);
  /** Рецептата от формата, която листът „Поправи с AI“ поправя и с която сравнява; взета при отваряне без поправка. */
  const [snapshot, setSnapshot] = useState<{
    base: RevisionBase;
    target: RevisionTarget;
    /** Частите, слети в нея. */
    mergedParts: readonly string[];
  }>();
  /** Поправката, която още чака или не е решена: затвореният и отворен пак лист продължава нея, със същата рецепта. */
  const [revisionId, setRevisionId] = useState<string>();
  /** Приетата поправка във формата: одобрението я маркира приета. */
  const [acceptedRevision, setAcceptedRevision] = useState<string>();
  const [replacement, setReplacement] = useState<AiReplacement>();
  const rejectAction = {
    label: 'Отхвърли',
    disabled: reject.isPending,
    onClick: () => {
      // В лентата е грешката от последното действие.
      approve.reset();
      reject.mutate(suggestion.id, { onSuccess: () => onRejected() });
    },
  };

  return (
    <>
      {duplicate && (
        <DuplicateWarning duplicate={duplicate}>
          <Link
            to="/recipes/$id"
            params={{ id: duplicate.id }}
            className="button"
          >
            Отвори
          </Link>
          <button
            type="button"
            className="button button--quiet"
            onClick={() => setImportedAnyway(duplicate.id)}
          >
            {imported ? 'Внеси въпреки това' : 'Одобри въпреки това'}
          </button>
        </DuplicateWarning>
      )}
      {(hasPhotos || appliance || note || source || text) && (
        <section className="suggestions__section">
          {hasPhotos && <SourcePhotoThumbnails photos={photos} />}
          {appliance && (
            <p className="suggestion-card__meta">
              <ApplianceBadge name={appliance} />
            </p>
          )}
          {note && (
            <p
              className={
                imported
                  ? 'suggestion-note suggestion-note--warning'
                  : 'suggestion-note'
              }
            >
              <strong className="suggestion-note__label">
                {imported ? 'AI допусна:' : 'Защо:'}
              </strong>{' '}
              {note}
            </p>
          )}
          {(source || text || hasPhotos) && (
            <div className="recipes__actions">
              <RecipeSource
                url={source}
                text={text}
                photos={photos}
                label="Отвори източника"
                className="button button--quiet"
              />
            </div>
          )}
        </section>
      )}
      {values === undefined ? (
        <>
          <Spinner />
          {/* Отхвърлянето не чака продуктите; одобрението чака формата. */}
          <ActionBar
            primary={{ label: 'Одобри', onClick: () => {}, disabled: true }}
            secondary={[rejectAction, { label: 'Откажи', onClick: onCancel }]}
          >
            {reject.error !== null && <ErrorBox error={reject.error} />}
          </ActionBar>
        </>
      ) : (
        <RecipeForm
          key={suggestion.id}
          controlled={{ values, onChange: changeValues }}
          onNewProductLinked={linkProduct}
          submitLabel="Одобри"
          blocked={
            attempted && blockers.length > 0
              ? // Една причина: на нисък екран лентата не бива да закрие картата. Другите са в картите си.
                [
                  blockers[0],
                  ...(blockers.length > 1
                    ? [`и\u00a0още\u00a0${blockers.length - 1}`]
                    : []),
                ].join(' · ')
              : undefined
          }
          requireResolvedIngredients
          isSubmitting={approve.isPending}
          // Грешката от „Одобри“ или „Отхвърли“: и двете са в лентата, а всяко нулира другото.
          submitError={reject.error ?? approve.error}
          onSubmit={(input) => {
            reject.reset();
            if (blockers.length > 0) {
              approve.reset();
              setAttempted(true);
              const stopped = checkedParts.find(partBlocker);
              if (stopped) {
                showPart(stopped.id);
              }
              return;
            }
            const decisions = partDecisions(parts);
            approve.mutate(
              // „Без уред“ е `null`: без поле API-то би взело уреда на предложението.
              {
                id: suggestion.id,
                input: {
                  ...input,
                  appliance: input.appliance ?? null,
                  ...(acceptedRevision ? { revisionId: acceptedRevision } : {}),
                  ...(decisions.length > 0 ? { parts: decisions } : {}),
                },
              },
              { onSuccess: ({ recipe }) => onApproved(recipe.id) },
            );
          }}
          onCancel={onCancel}
          primaryAction={
            duplicate && {
              label: 'Отвори',
              onClick: () =>
                void navigate({
                  to: '/recipes/$id',
                  params: { id: duplicate.id },
                }),
            }
          }
          extraActions={[rejectAction]}
          aiReplacement={replacement}
          aiActions={(values) => {
            const revisable = toRevisableRecipe(values);
            return (
              <div className="recipe-form__ai">
                <button
                  type="button"
                  className="button button--quiet recipe-form__refine"
                  disabled={
                    connection.disabled ||
                    (!revisable && revisionId === undefined)
                  }
                  aria-describedby={connection.describedBy}
                  onClick={() => {
                    if (revisionId === undefined && revisable) {
                      setSnapshot({
                        base: revisionBaseOf(
                          revisable.recipe,
                          revisable.linked,
                        ),
                        target: {
                          suggestionId: suggestion.id,
                          recipe: revisable.recipe,
                        },
                        mergedParts: parts
                          .filter(({ choice }) => choice === 'merged')
                          .map(({ id }) => id),
                      });
                    }
                    setRevising(true);
                  }}
                >
                  ✏️ Поправи с AI
                </button>
                {connection.hint}
              </div>
            );
          }}
        >
          <ImportParts
            parts={checkedParts}
            limitText={limitText}
            showMissing={attempted}
            onNewProductLinked={linkProduct}
            mergeProblem={mergeProblem}
            onChoose={onChoosePart}
            onEdit={onEditPart}
          />
        </RecipeForm>
      )}
      {revising && snapshot && (
        <ReviseSheet
          recipe={snapshot.base}
          target={snapshot.target}
          requestId={revisionId}
          onRequested={setRevisionId}
          onAccept={(accepted, revision) => {
            setReplacement((current) => {
              const next = revisionReplacement(revision, current);
              let rows = next.ingredients ?? [];
              for (const [name, ingredient] of linkedProducts) {
                rows = linkNewProduct(rows, name, ingredient);
              }
              return { ...next, ingredients: rows };
            });
            setPartStates((current) =>
              partsAfterRevision(current, snapshot.mergedParts),
            );
            setAcceptedRevision(accepted);
            setRevisionId(undefined);
            setRevising(false);
          }}
          onRejected={() => {
            setRevisionId(undefined);
            setRevising(false);
          }}
          onClose={() => setRevising(false)}
        />
      )}
    </>
  );
}
