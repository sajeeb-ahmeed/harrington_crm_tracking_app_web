"use client";
import type { FormEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActiveBrowserTracker } from "./enterprise";
import { setBusinessTimeZone } from "./enterprise/shared";
import type {
  ActionDialogState,
  CatalogDetails,
  CatalogRecord,
  ClientDetails,
  ClientRecord,
  ConfirmDialogState,
  Dashboard,
  DepartmentOption,
  FollowUpRecord,
  ProfileRecord,
  RoleOption,
  Toast,
  UserDetails,
  UserRecord,
  View,
  Visit,
} from "./types";
import { NAV_ITEMS } from "./constants";
import { normalizeUserRecord } from "./utils/formatters";
import { AccessScreen, LoadingScreen } from "./features/access/AccessScreen";
import { AppSidebar } from "./components/shell/AppSidebar";
import { AppTopbar } from "./components/shell/AppTopbar";
import { CommandPalette } from "./components/shell/CommandPalette";
import { MobileNavigation } from "./components/shell/MobileNavigation";
import { WorkspaceContent } from "./components/shell/WorkspaceContent";
import { AppModalLayer, type ModalName } from "./components/shell/AppModalLayer";
import { captureBusinessCheckpoint } from "./utils/checkpoint-capture";
import { CATALOG_FILTER_DEFAULTS, CLIENT_FILTER_DEFAULTS, FOLLOW_UP_FILTER_DEFAULTS, getInitialFilters, getInitialView, USER_FILTER_DEFAULTS, VISIT_FILTER_DEFAULTS } from "./utils/navigation-state";
import { loginErrorWithRetry, signInIdentityKey } from "./utils/login-identity";

export function HarringtonApp() {
  const [view, setView] = useState<View>(getInitialView);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [roleOptions, setRoleOptions] = useState<RoleOption[]>([]);
  const [departmentOptions, setDepartmentOptions] = useState<DepartmentOption[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [catalogs, setCatalogs] = useState<CatalogRecord[]>([]);
  const [followUps, setFollowUps] = useState<FollowUpRecord[]>([]);
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [userDetails, setUserDetails] = useState<UserDetails | null>(null);
  const [clientDetails, setClientDetails] = useState<ClientDetails | null>(null);
  const [catalogDetails, setCatalogDetails] = useState<CatalogDetails | null>(null);
  const [selectedVisit, setSelectedVisit] = useState<Visit | null>(null);
  const [selectedClient, setSelectedClient] = useState<ClientRecord | null>(null);
  const [selectedCatalog, setSelectedCatalog] = useState<CatalogRecord | null>(null);
  const [selectedFollowUp, setSelectedFollowUp] = useState<FollowUpRecord | null>(null);
  const [lastRefresh, setLastRefresh] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sectionLoading, setSectionLoading] = useState(false);
  const [modal, setModal] = useState<ModalName>(null);
  const [selectedUser, setSelectedUser] = useState<UserRecord | null>(null);
  const [toast, setToast] = useState<Toast>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState>(null);
  const [actionDialog, setActionDialog] = useState<ActionDialogState>(null);
  const [userFilters, setUserFilters] = useState(() => getInitialFilters("users", USER_FILTER_DEFAULTS));
  const [clientFilters, setClientFilters] = useState(() => getInitialFilters("clients", CLIENT_FILTER_DEFAULTS));
  const [visitFilters, setVisitFilters] = useState(() => getInitialFilters("visits", VISIT_FILTER_DEFAULTS));
  const [catalogFilters, setCatalogFilters] = useState(() => getInitialFilters("catalogs", CATALOG_FILTER_DEFAULTS));
  const [followUpFilters, setFollowUpFilters] = useState(() => getInitialFilters("followups", FOLLOW_UP_FILTER_DEFAULTS));
  const [accessState, setAccessState] = useState<{ status: number; message: string } | null>(null);
  const [loginError, setLoginError] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);
  const [registrationError, setRegistrationError] = useState("");
  const [registrationResult, setRegistrationResult] = useState("");
  const [registrationLoading, setRegistrationLoading] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const historyIndexRef = useRef(0);
  const activeActorIdRef = useRef<string | null>(null);
  const historyInitializedRef = useRef(false);
  const mainAreaRef = useRef<HTMLElement | null>(null);
  const api = useCallback(async (path: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (init?.body && !(init.body instanceof FormData)) headers.set("content-type", "application/json");
    let response = await fetch(path, { ...init, headers, cache: "no-store", credentials: "same-origin" });
    if (response.status === 401 && !path.startsWith("/api/auth/") && path !== "/api/local-login") {
      const refreshed = await fetch("/api/auth/refresh", { method: "POST", cache: "no-store", credentials: "same-origin" });
      if (refreshed.ok) response = await fetch(path, { ...init, headers, cache: "no-store", credentials: "same-origin" });
    }
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return { response, data };
  }, []);
  const notify = useCallback((type: NonNullable<Toast>["type"], message: string) => {
    setToast({ type, message });
    window.setTimeout(() => setToast(null), 4200);
  }, []);
  const requestConfirmation = useCallback((options: Omit<NonNullable<ConfirmDialogState>, "resolve">) => new Promise<boolean>((resolve) => {
    setConfirmDialog({ ...options, resolve });
  }), []);
  const closeConfirmation = useCallback((confirmed: boolean) => {
    setConfirmDialog((current) => {
      current?.resolve(confirmed);
      return null;
    });
  }, []);
  const requestActionInput = useCallback((options: Omit<NonNullable<ActionDialogState>, "resolve">) => new Promise<Record<string, string> | null>((resolve) => {
    setActionDialog({ ...options, resolve });
  }), []);
  const closeActionInput = useCallback((values: Record<string, string> | null) => {
    setActionDialog((current) => {
      current?.resolve(values);
      return null;
    });
  }, []);
  const resetSessionState = useCallback(() => {
    activeActorIdRef.current = null;
    setView("overview");
    setProfile(null);
    setUsers([]);
    setRoleOptions([]);
    setDepartmentOptions([]);
    setClients([]);
    setVisits([]);
    setCatalogs([]);
    setFollowUps([]);
    setSelectedUser(null);
    setSelectedClient(null);
    setSelectedCatalog(null);
    setSelectedVisit(null);
    setSelectedFollowUp(null);
    setUserDetails(null);
    setClientDetails(null);
    setCatalogDetails(null);
    setModal(null);
    setConfirmDialog(null);
    setActionDialog(null);
    setMobileMenuOpen(false);
    historyIndexRef.current = 0;
    if (typeof window !== "undefined") { const url = new URL(window.location.href); url.searchParams.set("view", "overview"); window.history.replaceState({ harringtonApp: true, view: "overview", index: 0 }, "", url); }
  }, []);
  const loadDashboard = useCallback(async () => {
    setLoading(true);
    const { response, data } = await api("/api/dashboard");
    if (!response.ok) {
      setDashboard(null);
      setAccessState({ status: response.status, message: String(data.error ?? "Could not load dashboard.") });
      setLoading(false);
      return;
    }
    const nextDashboard = data as unknown as Dashboard;
    setBusinessTimeZone(nextDashboard.businessTimeZone);
    if (activeActorIdRef.current && activeActorIdRef.current !== nextDashboard.actor.id) resetSessionState();
    activeActorIdRef.current = nextDashboard.actor.id;
    setDashboard(nextDashboard);
    setLastRefresh(nextDashboard.generatedAt ?? new Date().toISOString());
    setView((current) => {
      const item = NAV_ITEMS.find((entry) => entry.id === current);
      return item?.permission && !nextDashboard.actor.permissions.includes(item.permission) ? "overview" : current;
    });
    setAccessState(null);
    setLoading(false);
  }, [api, resetSessionState]);

  const loadUsers = useCallback(async () => {
    const query = new URLSearchParams(Object.entries(userFilters).filter(([, value]) => Boolean(value)) as [string, string][]);
    const { response, data } = await api(`/api/users?${query}`);
    if (!response.ok) throw new Error(String(data.error ?? "Could not load users."));
    const nextUsers = (Array.isArray(data.users) ? data.users : [])
      .map((record, index) => normalizeUserRecord(record, index))
      .filter((record): record is UserRecord => Boolean(record));
    setUsers(nextUsers);
    if (Array.isArray(data.roles)) setRoleOptions(data.roles as RoleOption[]);
    if (Array.isArray(data.departments)) setDepartmentOptions(data.departments as DepartmentOption[]);
  }, [api, userFilters]);

  const loadClients = useCallback(async () => {
    const query = new URLSearchParams(Object.entries(clientFilters).filter(([, value]) => Boolean(value)) as [string, string][]);
    const { response, data } = await api(`/api/clients?${query}`);
    if (!response.ok) throw new Error(String(data.error ?? "Could not load clients."));
    setClients((data.clients as ClientRecord[]) ?? []);
  }, [api, clientFilters]);

  const loadVisits = useCallback(async () => {
    const query = new URLSearchParams(Object.entries(visitFilters).filter(([, value]) => Boolean(value)) as [string, string][]);
    const { response, data } = await api(`/api/visits?${query}`);
    if (!response.ok) throw new Error(String(data.error ?? "Could not load visits."));
    setVisits((data.visits as Visit[]) ?? []);
  }, [api, visitFilters]);

  const loadCatalogs = useCallback(async () => {
    const query = new URLSearchParams(Object.entries(catalogFilters).filter(([, value]) => Boolean(value)) as [string, string][]);
    const { response, data } = await api(`/api/catalogs?${query}`);
    if (!response.ok) throw new Error(String(data.error ?? "Could not load catalogs."));
    setCatalogs((data.catalogs as CatalogRecord[]) ?? []);
  }, [api, catalogFilters]);

  const loadFollowUps = useCallback(async () => {
    const query = new URLSearchParams(Object.entries(followUpFilters).filter(([, value]) => Boolean(value)) as [string, string][]);
    const { response, data } = await api(`/api/follow-ups?${query}`);
    if (!response.ok) throw new Error(String(data.error ?? "Could not load follow-ups."));
    setFollowUps((data.followUps as FollowUpRecord[]) ?? []);
  }, [api, followUpFilters]);

  const loadProfile = useCallback(async () => {
    const expectedActorId = activeActorIdRef.current;
    const { response, data } = await api("/api/profile");
    if (!response.ok) throw new Error(String(data.error ?? "Could not load profile."));
    const nextProfile = data.profile as unknown as ProfileRecord;
    if (!expectedActorId || nextProfile.id !== expectedActorId || activeActorIdRef.current !== expectedActorId) {
      throw new Error("Your session changed while the profile was loading. Please open My profile again.");
    }
    setProfile(nextProfile);
  }, [api]);

  const loadUserDetails = useCallback(async (userId: string) => {
    setUserDetails(null);
    const { response, data } = await api(`/api/user-details?userId=${encodeURIComponent(userId)}`);
    if (!response.ok) throw new Error(String(data.error ?? "Could not load employee details."));
    setUserDetails(data as unknown as UserDetails);
  }, [api]);

  const loadClientDetails = useCallback(async (clientId: string) => {
    setClientDetails(null);
    const { response, data } = await api(`/api/client-details?clientId=${encodeURIComponent(clientId)}`);
    if (!response.ok) throw new Error(String(data.error ?? "Could not load client details."));
    setClientDetails(data as unknown as ClientDetails);
  }, [api]);

  const loadCatalogDetails = useCallback(async (requestId: string) => {
    setCatalogDetails(null);
    const { response, data } = await api(`/api/catalog-details?requestId=${encodeURIComponent(requestId)}`);
    if (!response.ok) throw new Error(String(data.error ?? "Could not load catalog details."));
    setCatalogDetails(data as unknown as CatalogDetails);
  }, [api]);

  useEffect(() => {
    if (!dashboard) return;
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible" && view === "overview") {
        loadDashboard().catch(() => undefined);
      }
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [dashboard, loadDashboard, view]);

  const openView = useCallback(async (nextView: View, historyMode: "push" | "replace" | "none" = "push") => {
    setMobileMenuOpen(false);
    if (typeof window !== "undefined" && historyInitializedRef.current) {
      const nextUrl = nextView === "overview" ? window.location.pathname : `${window.location.pathname}?view=${nextView}`;
      if (historyMode === "push" && nextView !== view) {
        historyIndexRef.current += 1;
        window.history.pushState({ harringtonApp: true, view: nextView, index: historyIndexRef.current }, "", nextUrl);
      } else if (historyMode === "replace") {
        window.history.replaceState({ harringtonApp: true, view: nextView, index: historyIndexRef.current }, "", nextUrl);
      }
    }
    setView(nextView);
    if (nextView !== view) {
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
      mainAreaRef.current?.scrollTo({ top: 0, left: 0, behavior: "auto" });
    }
    setSectionLoading(true);
    try {
      if (nextView === "overview") await loadDashboard();
      if (nextView === "users") await loadUsers();
      if (nextView === "clients") await Promise.all([loadClients(), users.length ? Promise.resolve() : loadUsers()]);
      if (nextView === "visits") await Promise.all([loadVisits(), clients.length ? Promise.resolve() : loadClients(), users.length ? Promise.resolve() : loadUsers()]);
      if (nextView === "followups") await Promise.all([loadFollowUps(), users.length ? Promise.resolve() : loadUsers()]);
      if (nextView === "catalogs") await loadCatalogs();
      if (nextView === "reports") await Promise.all([loadUsers(), loadClients(), loadVisits(), loadFollowUps(), loadCatalogs()]);
      if (nextView === "profile") await loadProfile();
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Could not load this section.");
    } finally {
      setSectionLoading(false);
    }
  }, [clients.length, loadCatalogs, loadClients, loadDashboard, loadFollowUps, loadProfile, loadUsers, loadVisits, notify, users.length, view]);

  useEffect(() => {
    if (historyInitializedRef.current) return;
    historyInitializedRef.current = true;
    historyIndexRef.current = 0;

    const url = new URL(window.location.href);
    const requested = url.searchParams.get("view") as View | null;
    const initialView = requested && NAV_ITEMS.some((item) => item.id === requested) ? requested : "overview";
    url.searchParams.set("view", initialView);
    window.history.replaceState({ harringtonApp: true, view: initialView, index: 0 }, "", url);

    const timer = window.setTimeout(() => {
      loadDashboard()
        .then(() => (initialView === "overview" ? undefined : openView(initialView, "none")))
        .catch((error) => {
          setLoading(false);
          notify("error", error instanceof Error ? error.message : "Could not load the application.");
        });
    }, 0);

    return () => window.clearTimeout(timer);
  }, [loadDashboard, notify, openView]);

  useEffect(() => {
    if (!historyInitializedRef.current) return;
    const activeFilters: Record<string, string> = view === "users" ? userFilters : view === "clients" ? clientFilters : view === "visits" ? visitFilters : view === "followups" ? followUpFilters : view === "catalogs" ? catalogFilters : {};
    const url = new URL(window.location.href);
    const knownKeys = new Set(["search", "location", "role", "status", "from", "to", "catalog", "owner", "user"]);
    knownKeys.forEach((key) => url.searchParams.delete(key));
    Object.entries(activeFilters).forEach(([key, value]) => {
      if (value && value !== "ALL") url.searchParams.set(key, value);
    });
    window.history.replaceState({ ...(window.history.state ?? {}), harringtonApp: true, view, index: historyIndexRef.current }, "", url);
  }, [catalogFilters, clientFilters, followUpFilters, userFilters, view, visitFilters]);

  useEffect(() => {
    const handlePopState = (event: PopStateEvent) => {
      const state = event.state as { harringtonApp?: boolean; view?: View; index?: number } | null;
      const nextView = state?.harringtonApp && state.view && NAV_ITEMS.some((item) => item.id === state.view) ? state.view : "overview";
      historyIndexRef.current = typeof state?.index === "number" ? state.index : 0;
      void openView(nextView, "none");
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [openView]);

  const handleBack = useCallback(() => {
    if (historyIndexRef.current > 0) {
      window.history.back();
      return;
    }
    if (view !== "overview") void openView("overview", "replace");
  }, [openView, view]);

  const openCreateModal = async (type: "user" | "client" | "visit") => {
    if (type === "client" || type === "visit") {
      if (!users.length && dashboard?.actor.role !== "SALES_USER") await loadUsers().catch(() => undefined);
      if (type === "visit" && !clients.length) await loadClients().catch(() => undefined);
    }
    setModal(type);
  };

  const submitUser = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(await requestConfirmation({ title: "Create team member", message: "Confirm this new employee profile and add it to Harrington CRM?", confirmLabel: "Create employee" }))) return;
    const fields = new FormData(form);
    const payload = Object.fromEntries(fields.entries());
    const photo = fields.get("photo");
    const { response, data } = await api("/api/users", { method: "POST", body: JSON.stringify(payload) });
    if (!response.ok) return notify("error", String(data.error ?? "Could not add user."));
    const created = data.user as { id: string };
    if (photo instanceof File && photo.size > 0) {
      const photoForm = new FormData();
      photoForm.set("userId", created.id);
      photoForm.set("photo", photo);
      const uploaded = await api("/api/photos", { method: "POST", body: photoForm });
      if (!uploaded.response.ok) notify("warning", `User added, but the photo could not be saved: ${String(uploaded.data.error ?? "upload failed")}`);
    }
    setModal(null);
    form.reset();
    notify("success", "Team member added successfully.");
    await Promise.all([loadUsers(), loadDashboard()]);
  };

  const submitClient = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(await requestConfirmation({ title: "Create client profile", message: "Confirm this client profile and add it to the client registry?", confirmLabel: "Create client" }))) return;
    const payload = Object.fromEntries(new FormData(form).entries());
    const { response, data } = await api("/api/clients", { method: "POST", body: JSON.stringify(payload) });
    if (!response.ok) return notify(response.status === 409 ? "warning" : "error", String(data.error ?? "Could not create client profile."));
    setModal(null);
    form.reset();
    notify("success", "Client profile created. Catalog distribution will be recorded from a client visit.");
    await Promise.all([loadClients(), loadDashboard()]);
  };

  const submitVisit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const intent = String(fields.get("visitIntent") || "SAVE");
    const payload = Object.fromEntries(fields.entries()) as Record<string, unknown>;
    delete payload.visitIntent;
    payload.setClientCoordinates = fields.get("setClientCoordinates") === "true";
    if (intent === "START") {
      if (!(await requestConfirmation({ title: "Start client visit", message: "Capture your current GPS and start dwell-time measurement for this client visit?", confirmLabel: "Start visit" }))) return;
      try {
        payload.location = await captureBusinessCheckpoint();
      } catch (error) {
        return notify("error", error instanceof Error ? error.message : "Current GPS position could not be obtained.");
      }
      const { response, data } = await api("/api/visits/start", { method: "POST", body: JSON.stringify({
        clientId: payload.clientId,
        userId: payload.userId,
        location: payload.location,
        setClientCoordinates: payload.setClientCoordinates,
      }) });
      if (!response.ok) return notify("error", String(data.error ?? "Could not start visit."));
      setModal(null);
      notify("success", "Visit started with a location checkpoint. End it from Edit after the meeting.");
      await Promise.all([loadVisits(), loadDashboard()]);
      return;
    }
    if (!(await requestConfirmation({ title: "Save client visit", message: "Confirm this visit record and capture current GPS evidence?", confirmLabel: "Save visit" }))) return;
    if (payload.outcome !== "Planned") {
      try {
        payload.checkpoint = await captureBusinessCheckpoint();
      } catch (error) {
        return notify("error", error instanceof Error ? error.message : "Current GPS position could not be obtained.");
      }
    }
    const { response, data } = await api("/api/visits", { method: "POST", body: JSON.stringify(payload) });
    if (!response.ok) return notify("error", String(data.error ?? "Could not save visit."));
    setModal(null);
    form.reset();
    const catalog = data.catalog as { catalogCode?: string } | null;
    notify("success", catalog?.catalogCode ? `Visit saved and catalog ${catalog.catalogCode} distributed.` : payload.outcome === "Planned" ? "Visit planned." : "Visit logged successfully.");
    await Promise.all([loadVisits(), loadClients(), loadCatalogs(), loadDashboard()]);
  };

  const submitProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(await requestConfirmation({ title: "Update my profile", message: "Save these changes to your Harrington profile?", confirmLabel: "Save profile" }))) return;
    if (!dashboard || !profile || profile.id !== dashboard.actor.id) return notify("error", "Profile session mismatch detected. Reload My profile before saving.");
    const fields = new FormData(form);
    const payload = Object.fromEntries([...fields.entries()].filter(([key]) => key !== "photo"));
    const { response, data } = await api("/api/profile", { method: "PATCH", body: JSON.stringify(payload) });
    if (!response.ok) return notify("error", String(data.error ?? "Could not update profile."));
    const photo = fields.get("photo");
    if (photo instanceof File && photo.size > 0) {
      const photoForm = new FormData();
      photoForm.set("userId", dashboard.actor.id);
      photoForm.set("photo", photo);
      const upload = await api("/api/photos", { method: "POST", body: photoForm });
      if (!upload.response.ok) return notify("warning", `Profile updated, but photo upload failed: ${String(upload.data.error ?? "upload failed")}`);
    }
    notify("success", "Profile details updated successfully.");
    await Promise.all([loadProfile(), loadDashboard()]);
  };

  const openUserActivity = async (user: UserRecord) => {
    setSelectedUser(user);
    setModal("userDetail");
    try {
      await loadUserDetails(user.id);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Could not load employee activity.");
      setModal(null);
    }
  };

  const openClientDetail = async (client: ClientRecord) => {
    setSelectedClient(client);
    setModal("clientDetail");
    try {
      await loadClientDetails(client.id);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Could not load client details.");
      setModal(null);
    }
  };

  const openCatalogDetail = async (record: CatalogRecord) => {
    setSelectedCatalog(record);
    setModal("catalogDetail");
    try {
      await loadCatalogDetails(record.id);
    } catch (error) {
      notify("error", error instanceof Error ? error.message : "Could not load catalog details.");
      setModal(null);
    }
  };

  const updateFollowUp = async (followUp: FollowUpRecord, status: "COMPLETED" | "CANCELLED") => {
    const values = await requestActionInput({
      title: status === "COMPLETED" ? "Complete follow-up" : "Cancel follow-up",
      message: `${status === "COMPLETED" ? "Complete" : "Cancel"} the follow-up for ${followUp.clientName}. This change will be recorded in the activity and audit history.`,
      submitLabel: status === "COMPLETED" ? "Mark complete" : "Cancel follow-up",
      tone: status === "CANCELLED" ? "danger" : "default",
      fields: [{ name: "note", label: status === "COMPLETED" ? "Completion note" : "Cancellation reason", type: "textarea", required: status === "CANCELLED", placeholder: "Add clear operational context" }],
    });
    if (!values) return;
    const note = values.note ?? "";
    const { response, data } = await api("/api/follow-ups", {
      method: "PATCH",
      body: JSON.stringify({ id: followUp.id, status, note }),
    });
    if (!response.ok) return notify("error", String(data.error ?? "Could not update follow-up."));
    notify("success", status === "COMPLETED" ? "Follow-up marked complete." : "Follow-up cancelled.");
    setModal(null);
    await Promise.all([loadFollowUps(), loadDashboard()]);
  };

  const changeUserStatus = async (user: UserRecord) => {
    const next = user.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    if (user.id === dashboard?.actor.id && next === "INACTIVE") return notify("warning", "You cannot deactivate your own account.");
    if (!(await requestConfirmation({ title: next === "INACTIVE" ? "Deactivate account" : next === "ACTIVE" && user.status === "PENDING" ? "Approve account" : "Activate account", message: `${next === "INACTIVE" ? "Deactivate" : user.status === "PENDING" ? "Approve" : "Activate"} ${user.name}?`, confirmLabel: next === "INACTIVE" ? "Deactivate" : user.status === "PENDING" ? "Approve" : "Activate", tone: next === "INACTIVE" ? "danger" : "default" }))) return;
    const { response, data } = await api("/api/users", { method: "PATCH", body: JSON.stringify({ id: user.id, status: next }) });
    if (!response.ok) return notify("error", String(data.error ?? "Could not update user."));
    notify("success", user.status === "PENDING" ? `${user.name} is approved and can now sign in.` : `${user.name} is now ${next.toLowerCase()}.`);
    await loadUsers();
  };

  const resetUserPassword = async (user: UserRecord) => {
    const values = await requestActionInput({
      title: "Reset employee password",
      message: `Set a secure temporary password for ${user.name}. Their existing sessions will be invalidated immediately.`,
      submitLabel: "Reset password",
      tone: "danger",
      fields: [{ name: "password", label: "New temporary password", type: "password", required: true, minLength: 12, placeholder: "12+ characters with uppercase, lowercase, and a number" }],
    });
    const password = values?.password;
    if (!password) return;
    const { response, data } = await api("/api/users", {
      method: "PATCH",
      body: JSON.stringify({ id: user.id, password }),
    });
    if (!response.ok) return notify("error", String(data.error ?? "Could not reset password."));
    notify("success", `Password reset for ${user.name}.`);
  };

  const reviewCatalog = async (record: CatalogRecord, action: "CONFIRM_DUPLICATE" | "REPLACEMENT") => {
    if (!(await requestConfirmation({
      title: action === "REPLACEMENT" ? "Issue replacement catalog" : "Confirm duplicate client",
      message: action === "REPLACEMENT" ? `Issue a controlled replacement for ${record.clientName}? The previous issuance will remain in history.` : `Confirm ${record.clientName} as a duplicate and close this request without issuing another catalog?`,
      confirmLabel: action === "REPLACEMENT" ? "Issue replacement" : "Confirm duplicate",
      tone: action === "REPLACEMENT" ? "default" : "danger",
    }))) return;
    const { response, data } = await api("/api/catalogs", {
      method: "POST",
      body: JSON.stringify({
        requestId: record.id,
        action,
        note: action === "REPLACEMENT" ? "Approved controlled replacement" : "Verified as an existing client",
      }),
    });
    if (!response.ok) return notify("error", String(data.error ?? "Could not review request."));
    notify("success", action === "REPLACEMENT" ? "Replacement catalog issued." : "Duplicate confirmed and closed.");
    await Promise.all([loadCatalogs(), loadDashboard()]);
  };

  const submitUserEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(await requestConfirmation({ title: "Update employee", message: "Save these changes to the employee profile?", confirmLabel: "Save employee" }))) return;
    if (!selectedUser) return;
    const payload = { id: selectedUser.id, ...Object.fromEntries(new FormData(form).entries()) };
    const { response, data } = await api("/api/users", { method: "PATCH", body: JSON.stringify(payload) });
    if (!response.ok) return notify("error", String(data.error ?? "Could not update user."));
    setModal(null);
    notify("success", "Employee profile updated.");
    await Promise.all([loadUsers(), loadDashboard()]);
  };

  const archiveUser = async (user: UserRecord) => {
    if (!(await requestConfirmation({ title: "Archive employee", message: `Archive ${user.name}? Login will be disabled while historical records remain available.`, confirmLabel: "Archive employee", tone: "danger" }))) return;
    const { response, data } = await api(`/api/users?id=${encodeURIComponent(user.id)}`, { method: "DELETE" });
    if (!response.ok) return notify("error", String(data.error ?? "Could not archive user."));
    notify("success", `${user.name} archived.`);
    await Promise.all([loadUsers(), loadDashboard()]);
  };

  const submitClientEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(await requestConfirmation({ title: "Update client", message: "Save these changes to the client profile?", confirmLabel: "Save client" }))) return;
    if (!selectedClient) return;
    const payload = { id: selectedClient.id, ...Object.fromEntries(new FormData(form).entries()) };
    const { response, data } = await api("/api/clients", { method: "PATCH", body: JSON.stringify(payload) });
    if (!response.ok) return notify("error", String(data.error ?? "Could not update client."));
    setModal(null);
    notify("success", "Client record updated.");
    await Promise.all([loadClients(), loadDashboard()]);
  };

  const archiveClient = async (client: ClientRecord) => {
    if (!(await requestConfirmation({ title: "Archive client", message: `Archive ${client.businessName}? Visits and catalog history will remain available.`, confirmLabel: "Archive client", tone: "danger" }))) return;
    const { response, data } = await api(`/api/clients?id=${encodeURIComponent(client.id)}`, { method: "DELETE" });
    if (!response.ok) return notify("error", String(data.error ?? "Could not archive client."));
    notify("success", `${client.businessName} archived.`);
    await Promise.all([loadClients(), loadDashboard()]);
  };

  const submitVisitEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(await requestConfirmation({ title: "Update visit", message: "Save these changes to the client visit history?", confirmLabel: "Save visit" }))) return;
    if (!selectedVisit) return;
    const fields = new FormData(form);
    const payload: Record<string, unknown> = { id: selectedVisit.id, ...Object.fromEntries(fields.entries()) };
    const completing = selectedVisit.status === "IN_PROGRESS" && ["FOLLOW_UP", "COMPLETED"].includes(String(payload.status));
    const addingDistribution = selectedVisit.catalogAction !== "DISTRIBUTED" && payload.catalogAction === "DISTRIBUTED";
    if (completing || addingDistribution) {
      try {
        payload.checkpoint = await captureBusinessCheckpoint();
      } catch (error) {
        return notify("error", error instanceof Error ? error.message : "Current GPS position could not be obtained.");
      }
    }
    const { response, data } = await api("/api/visits", { method: "PATCH", body: JSON.stringify(payload) });
    if (!response.ok) return notify("error", String(data.error ?? "Could not update visit."));
    setModal(null);
    notify("success", "Visit updated successfully.");
    await Promise.all([loadVisits(), loadFollowUps(), loadDashboard()]);
  };

  const cancelVisit = async (visit: Visit) => {
    const values = await requestActionInput({
      title: "Cancel client visit",
      message: `Cancel “${visit.title || visit.purpose}” while preserving the visit and audit history.`,
      submitLabel: "Cancel visit",
      tone: "danger",
      fields: [{ name: "reason", label: "Cancellation reason", type: "textarea", defaultValue: "Schedule changed", required: true }],
    });
    const reason = values?.reason?.trim();
    if (!reason) return;
    const { response, data } = await api("/api/visits", { method: "DELETE", body: JSON.stringify({ id: visit.id, reason }) });
    if (!response.ok) return notify("error", String(data.error ?? "Could not cancel visit."));
    setModal(null);
    notify("success", "Visit cancelled. History was preserved.");
    await Promise.all([loadVisits(), loadFollowUps(), loadDashboard()]);
  };

  const submitCatalogEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!(await requestConfirmation({ title: "Update catalog request", message: "Save these changes to the catalog request?", confirmLabel: "Save changes" }))) return;
    if (!selectedCatalog) return;
    const payload = { id: selectedCatalog.id, ...Object.fromEntries(new FormData(form).entries()) };
    const { response, data } = await api("/api/catalogs", { method: "PATCH", body: JSON.stringify(payload) });
    if (!response.ok) return notify("error", String(data.error ?? "Could not update catalog request."));
    setModal(null);
    notify("success", "Catalog request updated.");
    await loadCatalogs();
  };

  const cancelCatalog = async (record: CatalogRecord) => {
    if (!(await requestConfirmation({ title: "Cancel catalog request", message: `Cancel catalog request ${record.reference}? Issued catalog history cannot be cancelled.`, confirmLabel: "Cancel request", tone: "danger" }))) return;
    const { response, data } = await api("/api/catalogs", { method: "DELETE", body: JSON.stringify({ id: record.id }) });
    if (!response.ok) return notify("error", String(data.error ?? "Could not cancel catalog request."));
    notify("success", "Catalog request cancelled.");
    await Promise.all([loadCatalogs(), loadDashboard()]);
  };

  const editFollowUp = async (item: FollowUpRecord) => {
    const values = await requestActionInput({
      title: "Edit follow-up",
      message: `Update the next action and due date for ${item.clientName}.`,
      submitLabel: "Save follow-up",
      fields: [
        { name: "action", label: "Follow-up action", defaultValue: item.action, required: true },
        { name: "dueDate", label: "Due date", type: "date", defaultValue: item.dueDate, required: true },
      ],
    });
    const action = values?.action?.trim();
    const dueDate = values?.dueDate;
    if (!action || !dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return;
    const { response, data } = await api("/api/follow-ups", { method: "PATCH", body: JSON.stringify({ id: item.id, action, dueDate, status: item.status }) });
    if (!response.ok) return notify("error", String(data.error ?? "Could not update follow-up."));
    notify("success", "Follow-up updated.");
    await Promise.all([loadFollowUps(), loadDashboard()]);
  };

  const submitLocalLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    setLoginLoading(true);
    setLoginError("");
    const payload = Object.fromEntries(new FormData(form).entries());
    const identityKey = await signInIdentityKey(payload.email);
    const response = await fetch("/api/local-login", {
      method: "POST",
      headers: { "content-type": "application/json", ...(identityKey ? { "x-harrington-login-key": identityKey } : {}) },
      body: JSON.stringify(payload),
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      setLoginError(loginErrorWithRetry(response, String(data.error ?? "Could not sign in.")));
      setLoginLoading(false);
      return;
    }
    resetSessionState();
    await loadDashboard();
    setProfile(null);
    setLoginLoading(false);
  };

  const signOutLocal = async () => {
    if (!(await requestConfirmation({ title: "Sign out", message: "Sign out of this account now?", confirmLabel: "Sign out" }))) return;
    await fetch("/api/local-login", { method: "DELETE" });
    resetSessionState();
    setDashboard(null);
    setAccessState({ status: 401, message: "Sign in with your Harrington account to continue." });
    setLoginError("");
  };

  const submitSelfRegistration = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    setRegistrationLoading(true);
    setRegistrationError("");
    setRegistrationResult("");
    const response = await fetch("/api/register", { method: "POST", body: new FormData(form) });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      setRegistrationError(String(data.error ?? "Could not submit the Sales User profile."));
      setRegistrationLoading(false);
      return;
    }
    setRegistrationResult(String(data.message ?? "Registration submitted for Admin approval."));
    form.reset();
    setRegistrationLoading(false);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen((open) => !open);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const actor = dashboard?.actor;
  const allowedNav = NAV_ITEMS.filter((item) => { if (!actor) return item.id === "overview"; if (item.id === "hr") return true; if (item.id === "administration") return actor.permissions.some((permission) => ["roles.view", "departments.view", "settings.manage"].includes(permission)); return !item.permission || actor.permissions.includes(item.permission); });
  const mobilePriority: View[] = ["overview", "attendance", "chat", "tasks", "profile"];
  const mobileNavItems = mobilePriority.map((id) => allowedNav.find((item) => item.id === id)).filter((item): item is (typeof NAV_ITEMS)[number] => Boolean(item));
  const pageTitle = actor?.role === "SALES_USER" && view === "overview" ? "My field day" : NAV_ITEMS.find((item) => item.id === view)?.label ?? "Overview";

  if (loading && !dashboard) return <LoadingScreen />;
  if (!dashboard || accessState) {
    return <AccessScreen
      access={accessState}
      loginLoading={loginLoading}
      loginError={loginError}
      registrationLoading={registrationLoading}
      registrationError={registrationError}
      registrationResult={registrationResult}
      onLogin={submitLocalLogin}
      onRegister={submitSelfRegistration}
    />;
  }

  const activeActor = dashboard.actor;

  return (
    <div className="app-shell">
      <AppSidebar
        actor={activeActor}
        dashboard={dashboard}
        view={view}
        items={allowedNav}
        mobileOpen={mobileMenuOpen}
        onNavigate={openView}
      />

      {mobileMenuOpen && (
        <button
          className="sidebar-backdrop"
          aria-label="Close navigation"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      <main ref={mainAreaRef} className="main-area" id="main-content" tabIndex={-1}>
        <AppTopbar
          actor={activeActor}
          dashboard={dashboard}
          view={view}
          pageTitle={pageTitle}
          mobileMenuOpen={mobileMenuOpen}
          lastRefresh={lastRefresh}
          loading={loading}
          onToggleMenu={() => setMobileMenuOpen((open) => !open)}
          onBack={handleBack}
          onRefresh={() => { void loadDashboard(); }}
          onOpenCommand={() => setCommandOpen(true)}
          onSignOut={signOutLocal}
          onNavigate={openView}
        />
        <ActiveBrowserTracker actor={activeActor} api={api} notify={notify} />

        <WorkspaceContent
          view={view}
          actor={activeActor}
          dashboard={dashboard}
          users={users}
          clients={clients}
          visits={visits}
          followUps={followUps}
          catalogs={catalogs}
          profile={profile}
          sectionLoading={sectionLoading}
          userFilters={userFilters}
          clientFilters={clientFilters}
          visitFilters={visitFilters}
          followUpFilters={followUpFilters}
          catalogFilters={catalogFilters}
          setUserFilters={setUserFilters}
          setClientFilters={setClientFilters}
          setVisitFilters={setVisitFilters}
          setFollowUpFilters={setFollowUpFilters}
          setCatalogFilters={setCatalogFilters}
          api={api}
          notify={notify}
          onNavigate={openView}
          onCreate={openCreateModal}
          onLoadUsers={() => { void loadUsers(); }}
          onLoadClients={() => { void loadClients(); }}
          onLoadVisits={() => { void loadVisits(); }}
          onLoadFollowUps={() => { void loadFollowUps(); }}
          onLoadCatalogs={() => { void loadCatalogs(); }}
          onViewUser={openUserActivity}
          onEditUser={(user) => { setSelectedUser(user); setModal("userEdit"); }}
          onArchiveUser={archiveUser}
          onToggleUser={changeUserStatus}
          onResetUserPassword={resetUserPassword}
          onViewClient={openClientDetail}
          onEditClient={(client) => { setSelectedClient(client); setModal("clientEdit"); }}
          onArchiveClient={archiveClient}
          onViewVisit={(visit) => { setSelectedVisit(visit); setModal("visitDetail"); }}
          onEditVisit={(visit) => { setSelectedVisit(visit); setModal("visitEdit"); }}
          onCancelVisit={cancelVisit}
          onViewFollowUp={(item) => { setSelectedFollowUp(item); setModal("followUpDetail"); }}
          onEditFollowUp={editFollowUp}
          onUpdateFollowUp={updateFollowUp}
          onViewCatalog={openCatalogDetail}
          onEditCatalog={(record) => { setSelectedCatalog(record); setModal("catalogEdit"); }}
          onCancelCatalog={cancelCatalog}
          onReviewCatalog={reviewCatalog}
          onSubmitProfile={submitProfile}
        />
      </main>

      <CommandPalette
        key={commandOpen ? "open" : "closed"}
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        items={allowedNav}
        clients={clients}
        users={users}
        visits={visits}
        onNavigate={openView}
      />

      <MobileNavigation
        items={mobileNavItems}
        activeView={view}
        onNavigate={openView}
      />

      <AppModalLayer
        modal={modal}
        actor={activeActor}
        users={users}
        clients={clients}
        catalogs={catalogs}
        roleOptions={roleOptions}
        departmentOptions={departmentOptions}
        selectedUser={selectedUser}
        selectedClient={selectedClient}
        selectedVisit={selectedVisit}
        selectedCatalog={selectedCatalog}
        selectedFollowUp={selectedFollowUp}
        userDetails={userDetails}
        clientDetails={clientDetails}
        catalogDetails={catalogDetails}
        toast={toast}
        confirmDialog={confirmDialog}
        actionDialog={actionDialog}
        onCloseModal={() => setModal(null)}
        onCreateClientFromVisit={() => setModal("client")}
        onSubmitUser={submitUser}
        onSubmitUserEdit={submitUserEdit}
        onSubmitClient={submitClient}
        onSubmitClientEdit={submitClientEdit}
        onSubmitVisit={submitVisit}
        onSubmitVisitEdit={submitVisitEdit}
        onSubmitCatalogEdit={submitCatalogEdit}
        onOpenVisit={(visit) => { setSelectedVisit(visit); setModal("visitDetail"); }}
        onOpenFollowUp={(item) => { setSelectedFollowUp(item); setModal("followUpDetail"); }}
        onOpenCatalog={openCatalogDetail}
        onOpenUserMovement={(userId) => { setModal(null); void openView("locations"); const url = new URL(window.location.href); url.searchParams.set("employee", userId); window.history.replaceState(window.history.state, "", url); }}
        onUpdateFollowUp={updateFollowUp}
        onCloseConfirmation={closeConfirmation}
        onCloseActionInput={closeActionInput}
      />
    </div>
  );
}
