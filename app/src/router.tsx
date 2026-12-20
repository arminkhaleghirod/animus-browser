import { createHashRouter, Link } from "react-router";
import App from "./App";
import { FileNotice } from "./components/FileSheet";
import { About } from "./routes/About";
import { Chapter } from "./routes/Chapter";
import { FilePage } from "./routes/FilePage";
import { Files } from "./routes/Files";
import { Home } from "./routes/Home";
import { Network } from "./routes/Network";
import { Saga } from "./routes/Saga";
import { SearchPage } from "./routes/SearchPage";
import { Timeline } from "./routes/Timeline";

function NotFound() {
  return (
    <FileNotice title="No such file">
      <p>Nothing is filed at this address.</p>
      <p>
        <Link to="/" className="link">
          Back to the session start
        </Link>
      </p>
    </FileNotice>
  );
}

// Addresses:
//   /                      session start
//   /saga                  the story tour's index        ?era=<era id>
//   /saga/:chapterId       one tour chapter              ?at=<section id>
//   /files                 the file index                ?type=&q=&media=&letter=...
//   /file/:id              one entity's file (a release opens as its own world)
//   /network               the link chart                ?focus=<entity id>
//   /timeline              the chronology                ?from=&to=
//   /search                full search results           ?q=
//   /about                 sources, credits and settings
export const router = createHashRouter([
  {
    path: "/",
    element: <App />,
    children: [
      { index: true, element: <Home /> },
      { path: "saga", element: <Saga /> },
      { path: "saga/:chapterId", element: <Chapter /> },
      { path: "files", element: <Files /> },
      { path: "file/:id", element: <FilePage /> },
      { path: "network", element: <Network /> },
      { path: "timeline", element: <Timeline /> },
      { path: "search", element: <SearchPage /> },
      { path: "about", element: <About /> },
      { path: "*", element: <NotFound /> },
    ],
  },
]);
