import { useCallback, useEffect, useRef, useState } from "react";
import type { ControlInput } from "../types/simulation";

export type FlightKey = "w" | "a" | "s" | "d" | "q" | "e";

export interface ActiveFlightKeys {
  w: boolean;
  a: boolean;
  s: boolean;
  d: boolean;
  q: boolean;
  e: boolean;
}

const INITIAL_KEYS: ActiveFlightKeys = {
  w: false,
  a: false,
  s: false,
  d: false,
  q: false,
  e: false,
};

const CODE_TO_KEY: Record<string, FlightKey | undefined> = {
  KeyW: "w",
  KeyA: "a",
  KeyS: "s",
  KeyD: "d",
  KeyQ: "q",
  KeyE: "e",
};

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

function keysToControlInput(keys: ActiveFlightKeys): ControlInput {
  return {
    forward: (keys.w ? 1 : 0) - (keys.s ? 1 : 0),
    strafe: (keys.d ? 1 : 0) - (keys.a ? 1 : 0),
    vertical: (keys.e ? 1 : 0) - (keys.q ? 1 : 0),
  };
}

function hasActiveMovement(keys: ActiveFlightKeys): boolean {
  return keys.w || keys.a || keys.s || keys.d || keys.q || keys.e;
}

export interface UseKeyboardControlsOptions {
  onControlChange: (input: ControlInput) => void;
  onTogglePause: () => void;
  onReset: () => void;
}

export function useKeyboardControls({
  onControlChange,
  onTogglePause,
  onReset,
}: UseKeyboardControlsOptions) {
  const [activeKeys, setActiveKeys] = useState<ActiveFlightKeys>(INITIAL_KEYS);
  const keysRef = useRef<ActiveFlightKeys>(INITIAL_KEYS);

  const onControlRef = useRef(onControlChange);
  const onPauseRef = useRef(onTogglePause);
  const onResetRef = useRef(onReset);
  onControlRef.current = onControlChange;
  onPauseRef.current = onTogglePause;
  onResetRef.current = onReset;

  const updateKeyState = useCallback((key: FlightKey, pressed: boolean) => {
    if (keysRef.current[key] === pressed) {
      return;
    }
    const next: ActiveFlightKeys = { ...keysRef.current, [key]: pressed };
    keysRef.current = next;
    setActiveKeys(next);
    onControlRef.current(keysToControlInput(next));
  }, []);

  const clearAllKeys = useCallback(() => {
    if (!hasActiveMovement(keysRef.current)) {
      return;
    }
    keysRef.current = INITIAL_KEYS;
    setActiveKeys(INITIAL_KEYS);
    onControlRef.current({ forward: 0, strafe: 0, vertical: 0 });
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isEditableElement(event.target)) {
        return;
      }

      if (event.code === "Space") {
        event.preventDefault();
        if (!event.repeat) {
          onPauseRef.current();
        }
        return;
      }

      if (event.code === "KeyR" && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        if (!event.repeat) {
          onResetRef.current();
        }
        return;
      }

      const flightKey = CODE_TO_KEY[event.code];
      if (flightKey) {
        event.preventDefault();
        updateKeyState(flightKey, true);
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      const flightKey = CODE_TO_KEY[event.code];
      if (flightKey) {
        updateKeyState(flightKey, false);
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        clearAllKeys();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", clearAllKeys);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", clearAllKeys);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [clearAllKeys, updateKeyState]);

  // Continuous 20 Hz input refresh while any movement key is held
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (hasActiveMovement(keysRef.current)) {
        onControlRef.current(keysToControlInput(keysRef.current));
      }
    }, 50);
    return () => window.clearInterval(timer);
  }, []);

  return {
    activeKeys,
    currentInput: keysToControlInput(activeKeys),
    setVirtualKey: updateKeyState,
    clearAllKeys,
  };
}
