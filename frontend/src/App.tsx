import { useCallback, useEffect, useState } from "react";
import "./App.css";
import { ControlRoom } from "./pages/ControlRoom";
import { LandingPage } from "./pages/LandingPage";

type AppView = "landing" | "control-room";

function resolveViewFromLocation(): AppView {
  return window.location.hash === "#control-room" ? "control-room" : "landing";
}

export function App() {
  const [view, setView] = useState<AppView>(resolveViewFromLocation);

  useEffect(() => {
    const onHashChange = () => {
      setView(resolveViewFromLocation());
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const openControlRoom = useCallback(() => {
    window.location.hash = "#control-room";
    setView("control-room");
  }, []);

  const openLanding = useCallback(() => {
    if (window.location.hash === "#control-room") {
      window.history.pushState(null, "", window.location.pathname + window.location.search);
    }
    setView("landing");
    window.scrollTo({ top: 0 });
  }, []);

  if (view === "control-room") {
    return <ControlRoom onOpenLanding={openLanding} />;
  }

  return <LandingPage onLaunchControlRoom={openControlRoom} />;
}

export default App;
