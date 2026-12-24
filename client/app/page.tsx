"use client";

// The menu: one frame (components/menu) and whichever screen is in it. The
// match is its own route; matchmaking and player-made rooms stay here, in
// useMatchmaking, while you look around.

import { useCallback, useEffect, useState } from "react";

import { AccountScreen, type AccountMode } from "@/components/account/AccountScreen";
import { PlayerStatsScreen } from "@/components/account/PlayerStatsScreen";
import { FriendsScreen } from "@/components/lobby/FriendsScreen";
import { HomeScreen } from "@/components/lobby/HomeScreen";
import { PrivateMatchScreen } from "@/components/lobby/PrivateMatchScreen";
import { SearchingScreen } from "@/components/lobby/SearchingScreen";
import { WaitingRoomScreen } from "@/components/lobby/WaitingRoomScreen";
import { Frame } from "@/components/menu/Frame";
import { Identity, Nav } from "@/components/menu/Header";
import { SettingsScreen } from "@/components/settings/SettingsScreen";
import { useAccountStore } from "@/hooks/useAccountStore";
import { useFriendsStore, useLobbyConnection } from "@/hooks/useFriendsStore";
import { useLandingAnalytics } from "@/hooks/useLandingAnalytics";
import { useMatchmaking, MATCH_SIZE } from "@/hooks/useMatchmaking";
import { useRunToReturnTo } from "@/hooks/useRunToReturnTo";
import { usePlayerStore } from "@/hooks/usePlayerStore";
import { requestGameFullscreen } from "@/lib/fullscreen";
import { markTutorialSeen, takeFindMatch, tutorialSeen } from "@/lib/tutorial/progress";

type MenuScreen = "home" | "friends" | "stats" | "settings" | "private" | "account";

/** Browsers only allow it from a tap, so call it from one that leads into a match. */
function enterFullscreenOnTouch() {
  if (window.matchMedia("(pointer: coarse)").matches) requestGameFullscreen();
}

export default function Menu() {
  useLandingAnalytics();

  const {
    status: matchmakingStatus,
    isMatchmaking,
    roomId,
    players: lobbyPlayers,
    error: matchmakingError,
    findMatch,
    cancelMatch,
    clearError,
    room,
    roomStarted,
    isHost,
    createRoom,
    joinRoom,
    startRoom,
    setTeam,
    leaveRoom,
  } = useMatchmaking();

  const { username, setDerivedUsername, restoreChoices } = usePlayerStore();
  useEffect(() => { restoreChoices(); }, [restoreChoices]);

  const { account, restore } = useAccountStore();
  useEffect(() => { void restore(); }, [restore]);
  useEffect(() => { clearError(); }, [account, clearError]);

  useLobbyConnection();
  const friendRequests = useFriendsStore((s) => s.incoming.length);

  const [screen, setScreen] = useState<MenuScreen>("home");
  const [accountMode, setAccountMode] = useState<AccountMode>("login");
  // Where logging in was asked for, to go back there afterwards.
  const [accountFrom, setAccountFrom] = useState<MenuScreen>("home");

  const openAccount = (mode: AccountMode) => {
    setAccountMode(mode);
    setAccountFrom(screen === "account" ? "home" : screen);
    setScreen("account");
  };
  const closeAccount = useCallback(() => setScreen(accountFrom), [accountFrom]);
  const goHome = useCallback(() => setScreen("home"), []);

  // Being put in a room takes over, and leaving it lands on the home screen.
  useEffect(() => { if (room) setScreen("home"); }, [room]);
  // Logged out: there is no friends list to show.
  useEffect(() => { if (!account) setScreen((s) => (s === "friends" ? "home" : s)); }, [account]);

  const runToReturnTo = useRunToReturnTo(!isMatchmaking && !room);

  const inLobby = isMatchmaking && !!roomId;
  const view = room ? "room" : inLobby ? "lobby" : screen;
  const inRoom = view === "room" || view === "lobby";

  useEffect(() => {
    if (view === "home" || inRoom) return;
    const onKey = (e: KeyboardEvent) => {
      // A menu that is open takes Escape for itself.
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (view === "account") closeAccount();
      else goHome();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, inRoom, closeAccount, goHome]);

  // Default the callsign to a random Guest_ name so "Find Match" works without
  // typing anything. Runs in an effect, not at render, to avoid an SSR mismatch;
  // skipped when a name is already set so returning from a match keeps it.
  useEffect(() => {
    if (!usePlayerStore.getState().username) {
      setDerivedUsername(`Guest_${Math.random().toString(36).slice(2, 8)}`);
    }
  }, [setDerivedUsername]);

  // First visit: offer the tutorial until it is finished or waved away.
  const [offerTutorial, setOfferTutorial] = useState(false);
  useEffect(() => { setOfferTutorial(!tutorialSeen()); }, []);
  const dismissTutorial = () => {
    markTutorialSeen();
    setOfferTutorial(false);
  };

  // "Find Match" on the tutorial's last screen lands here.
  useEffect(() => {
    if (username && takeFindMatch()) findMatch(username);
  }, [username, findMatch]);

  const handleFindMatch = () => {
    // The tap is a real user gesture before the match starts: go fullscreen
    // + landscape now on touch devices (desktop requests it in the game page).
    enterFullscreenOnTouch();
    findMatch(username);
  };
  const handleJoinRoom = async (id: string) => {
    enterFullscreenOnTouch();
    await joinRoom(id, username);
  };
  const handleStartRoom = () => {
    enterFullscreenOnTouch();
    return startRoom();
  };

  let content;
  if (view === "room" && room) {
    content = (
      <WaitingRoomScreen
        room={room}
        players={lobbyPlayers}
        isHost={isHost}
        starting={roomStarted}
        onStart={handleStartRoom}
        onSetTeam={setTeam}
        onLeave={leaveRoom}
      />
    );
  } else if (view === "lobby") {
    content = <SearchingScreen players={lobbyPlayers} matchSize={MATCH_SIZE} status={matchmakingStatus} onCancel={cancelMatch} />;
  } else if (view === "friends") {
    content = <FriendsScreen onJoin={handleJoinRoom} onBack={goHome} />;
  } else if (view === "stats") {
    content = <PlayerStatsScreen onPlay={goHome} onLogIn={() => openAccount("login")} />;
  } else if (view === "settings") {
    content = <SettingsScreen onDone={goHome} />;
  } else if (view === "private") {
    content = (
      <PrivateMatchScreen
        loggedIn={!!account}
        onSignUp={() => openAccount("signup")}
        onCreate={createRoom}
        onJoin={handleJoinRoom}
        onBack={goHome}
      />
    );
  } else if (view === "account") {
    content = <AccountScreen mode={accountMode} onModeChange={setAccountMode} onDone={closeAccount} />;
  } else {
    content = (
      <HomeScreen
        searching={isMatchmaking}
        status={matchmakingStatus}
        error={matchmakingError}
        runToReturnTo={runToReturnTo}
        onReturn={enterFullscreenOnTouch}
        offerTutorial={offerTutorial}
        onPlayTutorial={enterFullscreenOnTouch}
        onDismissTutorial={dismissTutorial}
        onFindMatch={handleFindMatch}
        onCancel={cancelMatch}
        onPrivateMatch={() => setScreen("private")}
      />
    );
  }

  return (
    <Frame
      screenKey={view}
      header={
        <>
          <Identity disabled={isMatchmaking || inRoom} onHome={goHome} onLogIn={() => openAccount("login")} />
          <Nav
            current={view}
            requests={friendRequests}
            // In a room there is only the room; while searching, nothing that leads out of the search.
            disabled={{ friends: inRoom || isMatchmaking, stats: inRoom, tutorial: inRoom || isMatchmaking, settings: inRoom }}
            onOpen={(next) => {
              if (next === "friends" && !account) openAccount("signup");
              else setScreen(screen === next ? "home" : next);
            }}
            onTutorial={enterFullscreenOnTouch}
          />
        </>
      }
    >
      {content}
    </Frame>
  );
}
