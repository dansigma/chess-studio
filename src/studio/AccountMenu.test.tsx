import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { teardownDom } from "../test-utils/dom.ts";

let onBrowserSignOut: () => unknown;
let onServerSignOut: (next?: string) => void;
mock.module("@/src/lib/supabase/client", {
  namedExports: { createBrowserSupabase: () => ({ auth: { signOut: async () => onBrowserSignOut() } }) },
});
mock.module("next/navigation", { namedExports: { useRouter: () => ({}) } });
mock.module("@/app/login/actions", { namedExports: { signOut: async (next?: string) => onServerSignOut(next) } });

test("sign-out commits the Library deletion before redirecting and invalidates older saves", async (t) => {
  t.after(teardownDom);
  const oldLibrary = { folders: [{ id: "old", name: "Old", parentId: null }], databases: [] };
  const key = "studio-clone-files";
  window.localStorage.setItem(key, JSON.stringify(oldLibrary));
  let snapshot: typeof oldLibrary | undefined = oldLibrary;
  const saveOpened = Promise.withResolvers<void>();
  const deleteStarted = Promise.withResolvers<void>();
  let releaseSave: () => void = () => {};
  let finishDelete: () => void = () => {};
  let opening = 0;
  let deletes = 0;
  Object.defineProperty(window, "indexedDB", { configurable: true, value: { open() {} } });
  t.after(() => Reflect.deleteProperty(window, "indexedDB"));
  t.mock.method(window.indexedDB, "open", () => {
    const request = {
      onsuccess: () => {},
      result: {
        close() {},
        transaction() {
          let deleting = false;
          const transaction = {
            oncomplete: () => {},
            objectStore: () => ({
              put: (value: typeof oldLibrary) => { snapshot = value; return {}; },
              get: () => ({ result: snapshot }),
              delete: () => {
                deleting = true;
                const finish = () => {
                  snapshot = undefined;
                  transaction.oncomplete();
                };
                // The test holds the first (pre-sign-out) delete open; the
                // session reset's second delete completes on its own.
                if (++deletes === 1) {
                  finishDelete = finish;
                  deleteStarted.resolve();
                } else {
                  setImmediate(finish);
                }
                return {};
              },
            }),
          };
          setImmediate(() => {
            if (!deleting) transaction.oncomplete();
          });
          return transaction;
        },
      },
    };
    if (++opening === 1) {
      releaseSave = () => request.onsuccess();
      saveOpened.resolve();
    } else {
      queueMicrotask(() => request.onsuccess());
    }
    return request;
  });

  const { EMPTY_FILES, loadLocalFiles, saveLocalFiles } = await import("@/src/lib/user-files");
  const { useStudioStore } = await import("@/src/store/studio-store");
  const { signOutEverywhere } = await import("./AccountMenu");
  // Supabase can notify the shell before its signOut promise resolves.
  let browserSignedOut = false;
  onBrowserSignOut = () => {
    browserSignedOut = true;
    void useStudioStore.getState().setUser(null);
  };
  useStudioStore.setState({ user: { id: "previous-account", email: null } });
  const slowSave = saveLocalFiles(oldLibrary);
  const queuedSave = saveLocalFiles(oldLibrary);
  await saveOpened.promise;
  let redirected = false;
  onServerSignOut = () => {
    assert.equal(snapshot, undefined);
    assert.equal(window.localStorage.getItem(key), null);
    redirected = true;
  };
  const signingOut = signOutEverywhere();
  try {
    await Promise.race([
      deleteStarted.promise,
      signingOut.then(() => assert.fail("redirected before deleting the Library")),
    ]);
    assert.equal(browserSignedOut, false);
    assert.equal(redirected, false);
    finishDelete();
    await signingOut;
    assert.equal(redirected, true);
  } finally {
    releaseSave();
    finishDelete();
    await Promise.allSettled([slowSave, queuedSave, signingOut]);
  }
  assert.deepEqual(await loadLocalFiles(), EMPTY_FILES);
});

test("sign-out retries a failed session clear and still redirects when storage fails", async (t) => {
  t.after(teardownDom);
  let attempts = 0;
  Object.defineProperty(window, "indexedDB", {
    configurable: true,
    value: { open() { attempts++; throw new Error("Storage unavailable"); } },
  });
  t.after(() => Reflect.deleteProperty(window, "indexedDB"));

  const { useStudioStore } = await import("@/src/store/studio-store");
  const { signOutEverywhere } = await import("./AccountMenu");
  const { setUser } = useStudioStore.getState();
  setUser({ id: "second-account", email: null });
  assert.equal(await setUser(null), false);
  const calls: string[] = [];
  onBrowserSignOut = () => { calls.push("browser"); };
  onServerSignOut = () => { calls.push("server"); };

  await signOutEverywhere();

  assert.deepEqual(calls, ["browser", "server"]);
  assert.equal(attempts, 2);
});

test("sign-out clears again a Library save that lands after the first clear", async (t) => {
  t.after(teardownDom);
  let snapshot: unknown;
  Object.defineProperty(window, "indexedDB", {
    configurable: true,
    value: {
      open() {
        const request = {
          onsuccess: () => {},
          result: {
            close() {},
            transaction() {
              const transaction = {
                oncomplete: () => {},
                objectStore: () => ({
                  put: (value: unknown) => { snapshot = value; return {}; },
                  get: () => ({ result: snapshot }),
                  delete: () => { snapshot = undefined; return {}; },
                }),
              };
              setImmediate(() => transaction.oncomplete());
              return transaction;
            },
          },
        };
        queueMicrotask(() => request.onsuccess());
        return request;
      },
    },
  });
  t.after(() => Reflect.deleteProperty(window, "indexedDB"));

  const { saveLocalFiles } = await import("@/src/lib/user-files");
  const { useStudioStore } = await import("@/src/store/studio-store");
  const { signOutEverywhere } = await import("./AccountMenu");
  const lateLibrary = { folders: [{ id: "late", name: "Late", parentId: null }], databases: [] };
  useStudioStore.getState().setUser({ id: "late-save-account", email: null });
  // e.g. an account upload finishing while the browser sign-out request is in flight
  onBrowserSignOut = () => saveLocalFiles(lateLibrary);
  let snapshotAtRedirect: unknown = "not redirected";
  onServerSignOut = () => { snapshotAtRedirect = snapshot; };

  await signOutEverywhere();

  assert.equal(snapshotAtRedirect, undefined);
});

test("sign-out still runs the server sign-out when the Studio reset rejects", async (t) => {
  t.after(teardownDom);
  const { useStudioStore } = await import("@/src/store/studio-store");
  const { usePreferencesStore } = await import("@/src/store/preferences-store");
  const { signOutEverywhere } = await import("./AccountMenu");
  const calls: string[] = [];
  onBrowserSignOut = () => {
    calls.push("browser");
  };
  onServerSignOut = () => {
    calls.push("server");
  };
  useStudioStore.setState({ user: { id: "reset-fails-account", email: null } });
  usePreferencesStore.getState().setUser({ id: "reset-fails-account", email: null });
  const originalSetUser = useStudioStore.getState().setUser;
  useStudioStore.setState({
    setUser: async () => {
      throw new Error("session reset failed");
    },
  });
  try {
    await signOutEverywhere();
  } finally {
    useStudioStore.setState({ setUser: originalSetUser });
  }
  assert.deepEqual(calls, ["browser", "server"]);
  assert.equal(usePreferencesStore.getState().user, null);
});

// SIG-1760: switch-account goes through this same flow (Library clear,
// browser sign-out, Studio + preferences reset), so the previous account's
// local data cannot leak into the next one; the invite `next` is forwarded
// untouched to the shared server sign-out for its validated redirect.
test("SIG-1760: sign-out with a next runs the normal cleanup and forwards the next to the server sign-out", async (t) => {
  t.after(teardownDom);
  const { useStudioStore } = await import("@/src/store/studio-store");
  const { usePreferencesStore } = await import("@/src/store/preferences-store");
  const { signOutEverywhere } = await import("./AccountMenu");
  const calls: string[] = [];
  let serverNext: string | undefined;
  let userAtServer: unknown;
  onBrowserSignOut = () => {
    calls.push("browser");
  };
  onServerSignOut = (next) => {
    calls.push("server");
    serverNext = next;
    userAtServer = usePreferencesStore.getState().user;
  };
  useStudioStore.setState({ user: { id: "switch-from-account", email: null } });
  usePreferencesStore.getState().setUser({ id: "switch-from-account", email: null });

  await signOutEverywhere("/coach-invite/tok-switch");

  assert.deepEqual(calls, ["browser", "server"]);
  assert.equal(serverNext, "/coach-invite/tok-switch");
  // The preferences user is already cleared when the server redirect runs.
  assert.equal(userAtServer, null);
  assert.equal(usePreferencesStore.getState().user, null);
});
