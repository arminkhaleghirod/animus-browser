import { QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "react-router/dom";
import { queryClient } from "./lib/queries";
import { router } from "./router";

import "@fontsource-variable/bitter/wght.css";
import "@fontsource-variable/bitter/wght-italic.css";
import "@fontsource/barlow-semi-condensed/400.css";
import "@fontsource/barlow-semi-condensed/500.css";
import "@fontsource/barlow-semi-condensed/600.css";
import "@fontsource/michroma/400.css";

import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/shell.css";
import "./styles/file.css";
import "./styles/prose.css";
import "./styles/controls.css";
import "./styles/home.css";
import "./styles/saga.css";
import "./styles/files.css";
import "./styles/entry.css";
import "./styles/world.css";
import "./styles/network.css";
import "./styles/timeline.css";
import "./styles/search.css";
import "./styles/assistant.css";
import "./styles/about.css";
import "./styles/mobile.css";

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);
const app = (
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </React.StrictMode>
);

if (import.meta.env.VITE_TARGET === "web") {
  // The web build opens the archive in a worker first, with a loading sheet, and says so
  // plainly when the browser cannot run it.
  void import("./web/Boot").then(({ WebBoot, Unsupported, missingFeatures }) => {
    const missing = missingFeatures();
    root.render(missing ? <Unsupported missing={missing} /> : <WebBoot>{app}</WebBoot>);
  });
} else {
  root.render(app);
}
