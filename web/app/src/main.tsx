import { createRoot } from "react-dom/client";
import "./index.css";
import { readBoot } from "./boot";
import { Discover } from "./pages/Discover";
import { Login } from "./pages/Login";

const boot = readBoot();

function App() {
  if (boot.path === "login") return <Login boot={boot} />;
  return <Discover boot={boot} />;
}

createRoot(document.getElementById("root")!).render(<App />);
