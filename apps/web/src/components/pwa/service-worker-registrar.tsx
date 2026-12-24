import { useEffect } from "react";
import { toast } from "sonner";

const updateToastId = "app-update";
const updateCheckIntervalMs = 15 * 60 * 1000;

/** A form being typed in is the only thing an update reload must not interrupt. */
function hasUnsavedForm() {
  return Boolean(
    document.querySelector(
      '[data-mobile-form-state][data-dirty="true"], [data-mobile-form-state][data-submitting="true"]',
    ),
  );
}

/**
 * Registers the service worker of the installed app (production only). A new
 * version applies itself as soon as nothing is being typed — waiting for a
 * tap on the update toast left phones running old bundles for days, which
 * read as fixes "not working". With an unsaved form open it falls back to
 * offering the update by toast.
 */
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    let updateRequested = false;
    let refreshing = false;
    let registration: ServiceWorkerRegistration | undefined;
    let waitingWorker: ServiceWorker | undefined;

    function applyUpdate(worker: ServiceWorker) {
      updateRequested = true;
      worker.postMessage({ type: "SKIP_WAITING" });
    }

    function offerUpdate(worker: ServiceWorker) {
      waitingWorker = worker;
      if (!hasUnsavedForm()) {
        applyUpdate(worker);
        return;
      }
      toast("Nova versão disponível", {
        id: updateToastId,
        description: "Atualize para usar as últimas melhorias.",
        duration: Number.POSITIVE_INFINITY,
        action: {
          label: "Atualizar",
          onClick: () => applyUpdate(worker),
        },
      });
    }

    function watch(worker: ServiceWorker | null) {
      worker?.addEventListener("statechange", () => {
        // The first install has no controller yet: there is nothing to replace.
        if (worker.state === "installed" && navigator.serviceWorker.controller) offerUpdate(worker);
      });
    }

    function checkForUpdate() {
      if (document.visibilityState !== "visible") return;
      // Returning to the app with an update already waiting applies it now,
      // unless a form is mid-edit.
      if (waitingWorker && !updateRequested && !hasUnsavedForm()) {
        applyUpdate(waitingWorker);
        return;
      }
      void registration?.update().catch(() => {});
    }

    // The first install also claims the page; only an accepted update reloads it.
    function reloadOnce() {
      if (!updateRequested || refreshing) return;
      refreshing = true;
      window.location.reload();
    }

    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((registered) => {
        registration = registered;
        if (registered.waiting && navigator.serviceWorker.controller) {
          offerUpdate(registered.waiting);
        }
        registered.addEventListener("updatefound", () => watch(registered.installing));
      })
      .catch(() => {
        // Without a service worker the app still works online; nothing to tell the person.
      });

    navigator.serviceWorker.addEventListener("controllerchange", reloadOnce);
    document.addEventListener("visibilitychange", checkForUpdate);
    window.addEventListener("focus", checkForUpdate);
    const interval = window.setInterval(checkForUpdate, updateCheckIntervalMs);
    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", reloadOnce);
      document.removeEventListener("visibilitychange", checkForUpdate);
      window.removeEventListener("focus", checkForUpdate);
      window.clearInterval(interval);
    };
  }, []);

  return null;
}
