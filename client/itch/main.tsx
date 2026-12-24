// Entry of the itch.io build: the game's three pages without the Next.js server.
import { createRoot } from "react-dom/client";
import Home from "@/app/page";
import Match from "@/app/forest/[id]/page";
import Tutorial from "@/app/tutorial/page";
import { usePathname } from "./navigation";

function App() {
  const path = usePathname();
  if (path === "/tutorial") return <Tutorial />;
  if (path.startsWith("/forest/")) return <Match key={path} />;
  return <Home />;
}

createRoot(document.getElementById("root")!).render(<App />);
