import { Link, matchPath, useLocation, useNavigate } from "react-router";
import { stepName, useSaga, type SagaStep } from "../lib/saga";
import { useUi } from "../state/ui";

function two(n: number): string {
  return String(n).padStart(2, "0");
}

/**
 * The reader's place in the story, docked to the foot of the window.
 *
 * Inside a chapter it is the way on: the chapter before, the chapter after, and a list to jump
 * anywhere, so reading never has to pass back through the index. Outside the saga, after a chapter
 * has been open, it is the way back to the memory the reader left.
 */
export function StoryBar() {
  const location = useLocation();
  const navigate = useNavigate();
  const story = useUi((s) => s.story);
  const setStory = useUi((s) => s.setStory);
  const saga = useSaga();

  const reading = matchPath("/saga/:chapterId", location.pathname);
  const onIndex = location.pathname === "/saga";

  if (reading) {
    const id = reading.params.chapterId ?? "";
    // A side story opened while side stories are left out is still read in its place among them all.
    const ordered: SagaStep[] = saga.steps.some((s) => s.chapter.id === id) ? saga.steps : saga.all;
    const at = ordered.findIndex((s) => s.chapter.id === id);
    if (at === -1) return null;
    const here = ordered[at];
    const prev = at > 0 ? ordered[at - 1] : undefined;
    const next = at < ordered.length - 1 ? ordered[at + 1] : undefined;
    return (
      <nav className="storybar" aria-label="Your place in the story">
        {prev ? (
          <Link to={`/saga/${prev.chapter.id}`} className="storybar__turn">
            <span className="form-label storybar__long">Previous: {stepName(prev).toLowerCase()}</span>
            <span className="form-label storybar__short" aria-hidden="true">Previous</span>
            <span className="storybar__title">{prev.chapter.title}</span>
          </Link>
        ) : (
          <span className="storybar__turn storybar__turn--none">
            <span className="form-label">The story starts here</span>
          </span>
        )}
        <div className="storybar__where">
          <label className="form-label" htmlFor="storybar-jump">
            {here.side
              ? `Side story, after chapter ${two(here.after ?? 0)}`
              : `Chapter ${two(here.number ?? 0)} of ${saga.mainCount}`}
          </label>
          <select id="storybar-jump" value={id} onChange={(e) => navigate(`/saga/${e.target.value}`)}>
            {ordered.map((s) => (
              <option key={s.chapter.id} value={s.chapter.id}>
                {s.side ? "\u00a0\u00a0\u00a0\u00a0+ " : `${two(s.number ?? 0)}. `}
                {s.chapter.title}
                {s.chapter.media ? ` (${s.chapter.media.name}${s.chapter.kind === "modern" && !s.side ? ", present day" : ""})` : ""}
              </option>
            ))}
          </select>
        </div>
        {next ? (
          <Link to={`/saga/${next.chapter.id}`} className="storybar__turn storybar__turn--next">
            <span className="form-label storybar__long">Next: {stepName(next).toLowerCase()}</span>
            <span className="form-label storybar__short" aria-hidden="true">Next</span>
            <span className="storybar__title">{next.chapter.title}</span>
          </Link>
        ) : (
          <Link to="/saga" className="storybar__turn storybar__turn--next">
            <span className="form-label storybar__long">The story ends here</span>
            <span className="form-label storybar__short" aria-hidden="true">Chapters</span>
            <span className="storybar__title">Back to the list of chapters</span>
          </Link>
        )}
      </nav>
    );
  }

  if (!onIndex && story) {
    return (
      <nav className="storybar storybar--return" aria-label="Your place in the story">
        <Link to={`/saga/${story.chapterId}?at=${two(story.memory)}`} className="storybar__turn">
          <span className="form-label">Back to the story</span>
          <span className="storybar__title">
            {story.title}, memory {two(story.memory)}
          </span>
        </Link>
        <button type="button" className="storybar__away" onClick={() => setStory(null)}>
          Put away
        </button>
      </nav>
    );
  }

  return null;
}
