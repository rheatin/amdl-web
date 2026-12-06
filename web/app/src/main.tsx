import { createRoot } from "react-dom/client";
import "./index.css";
import { readBoot } from "./boot";
import { Discover } from "./pages/Discover";
import { Login } from "./pages/Login";
import { Search } from "./pages/Search";
import { Jobs } from "./pages/Jobs";
import { Library } from "./pages/Library";
import { Item } from "./pages/Item";
import { Settings } from "./pages/Settings";
import { JobConfig } from "./pages/JobConfig";
import { NotFound } from "./pages/NotFound";
import { PlayerProvider } from "./player/Player";

const boot = readBoot();

function Page() {
  switch (boot.path) {
    case "login":
      return <Login boot={boot} />;
    case "discover":
      return <Discover boot={boot} />;
    case "search":
      return <Search boot={boot} />;
    case "jobs":
      return <Jobs boot={boot} />;
    case "library":
      return <Library boot={boot} />;
    case "item":
      return <Item boot={boot} />;
    case "settings":
      return <Settings boot={boot} />;
    case "jobConfig":
      return <JobConfig boot={boot} />;
    case "notFound":
      return <NotFound boot={boot} />;
  }
}

createRoot(document.getElementById("root")!).render(
  boot.path === "login" ? <Page /> : (
    <PlayerProvider>
      <Page />
    </PlayerProvider>
  )
);
