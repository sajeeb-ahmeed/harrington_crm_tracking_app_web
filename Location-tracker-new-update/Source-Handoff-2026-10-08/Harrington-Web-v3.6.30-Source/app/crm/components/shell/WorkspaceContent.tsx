"use client";

import type { FormEvent } from "react";
import type {
  Actor,
  CatalogRecord,
  ClientRecord,
  Dashboard,
  FollowUpRecord,
  ProfileRecord,
  UserRecord,
  View,
  Visit,
} from "../../types";
import type { Api, Notice } from "../../enterprise";
import {
  AdministrationWorkspace,
  AttendanceWorkspace,
  AuditWorkspace,
  ChatWorkspace,
  HRWorkspace,
  LocationWorkspace,
  NotificationsWorkspace,
  TasksWorkspace,
} from "../../enterprise";
import { Overview } from "../../features/overview";
import { UsersView } from "../../features/users";
import { ClientsView } from "../../features/clients";
import { VisitsView } from "../../features/visits";
import { FollowUpsView } from "../../features/followups";
import { CatalogsView } from "../../features/catalogs";
import { ReportsView } from "../../features/reports";
import { ProfileView } from "../../features/profile";
import { StatePanel } from "../primitives";

export type UserFilters = {
  search: string;
  location: string;
  role: string;
  status: string;
  from: string;
  to: string;
};

export type ClientFilters = {
  search: string;
  location: string;
  catalog: string;
  owner: string;
  from: string;
  to: string;
};

export type VisitFilters = {
  search: string;
  location: string;
  status: string;
  user: string;
  catalog: string;
  from: string;
  to: string;
};

export type FollowUpFilters = {
  search: string;
  status: string;
  user: string;
  from: string;
  to: string;
};

export type CatalogFilters = { search: string; status: string };

export function WorkspaceContent({
  view,
  actor,
  dashboard,
  users,
  clients,
  visits,
  followUps,
  catalogs,
  profile,
  sectionLoading,
  userFilters,
  clientFilters,
  visitFilters,
  followUpFilters,
  catalogFilters,
  setUserFilters,
  setClientFilters,
  setVisitFilters,
  setFollowUpFilters,
  setCatalogFilters,
  api,
  notify,
  onNavigate,
  onCreate,
  onLoadUsers,
  onLoadClients,
  onLoadVisits,
  onLoadFollowUps,
  onLoadCatalogs,
  onViewUser,
  onEditUser,
  onArchiveUser,
  onToggleUser,
  onResetUserPassword,
  onViewClient,
  onEditClient,
  onArchiveClient,
  onViewVisit,
  onEditVisit,
  onCancelVisit,
  onViewFollowUp,
  onEditFollowUp,
  onUpdateFollowUp,
  onViewCatalog,
  onEditCatalog,
  onCancelCatalog,
  onReviewCatalog,
  onSubmitProfile,
}: {
  view: View;
  actor: Actor;
  dashboard: Dashboard;
  users: UserRecord[];
  clients: ClientRecord[];
  visits: Visit[];
  followUps: FollowUpRecord[];
  catalogs: CatalogRecord[];
  profile: ProfileRecord | null;
  sectionLoading: boolean;
  userFilters: UserFilters;
  clientFilters: ClientFilters;
  visitFilters: VisitFilters;
  followUpFilters: FollowUpFilters;
  catalogFilters: CatalogFilters;
  setUserFilters: (value: UserFilters) => void;
  setClientFilters: (value: ClientFilters) => void;
  setVisitFilters: (value: VisitFilters) => void;
  setFollowUpFilters: (value: FollowUpFilters) => void;
  setCatalogFilters: (value: CatalogFilters) => void;
  api: Api;
  notify: Notice;
  onNavigate: (view: View) => void;
  onCreate: (kind: "user" | "client" | "visit") => void;
  onLoadUsers: () => void;
  onLoadClients: () => void;
  onLoadVisits: () => void;
  onLoadFollowUps: () => void;
  onLoadCatalogs: () => void;
  onViewUser: (user: UserRecord) => void;
  onEditUser: (user: UserRecord) => void;
  onArchiveUser: (user: UserRecord) => void;
  onToggleUser: (user: UserRecord) => void;
  onResetUserPassword: (user: UserRecord) => void;
  onViewClient: (client: ClientRecord) => void;
  onEditClient: (client: ClientRecord) => void;
  onArchiveClient: (client: ClientRecord) => void;
  onViewVisit: (visit: Visit) => void;
  onEditVisit: (visit: Visit) => void;
  onCancelVisit: (visit: Visit) => void;
  onViewFollowUp: (item: FollowUpRecord) => void;
  onEditFollowUp: (item: FollowUpRecord) => void;
  onUpdateFollowUp: (
    item: FollowUpRecord,
    status: "COMPLETED" | "CANCELLED",
  ) => void;
  onViewCatalog: (record: CatalogRecord) => void;
  onEditCatalog: (record: CatalogRecord) => void;
  onCancelCatalog: (record: CatalogRecord) => void;
  onReviewCatalog: (
    record: CatalogRecord,
    action: "CONFIRM_DUPLICATE" | "REPLACEMENT",
  ) => void;
  onSubmitProfile: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const legacyLoading = sectionLoading && ["users", "clients", "visits", "followups", "catalogs", "reports", "profile"].includes(view);
  return (
    <div className="content-area" aria-busy={legacyLoading}>
      {sectionLoading && <div className="section-progress" />}
      {legacyLoading && <StatePanel title={`Loading ${view === "followups" ? "follow-ups" : view}`} detail="Preparing authorized records. Counts and empty states will appear after loading completes." tone="loading" />}

      {!legacyLoading && view === "overview" && (
        <Overview
          dashboard={dashboard}
          api={api}
          onNavigate={onNavigate}
          onNewClient={() => onCreate("client")}
          onNewVisit={() => onCreate("visit")}
          onOpenCatalog={onViewCatalog}
        />
      )}

      {!legacyLoading && view === "users" && actor.permissions.includes("users.view") && (
        <UsersView
          actor={actor}
          users={users}
          filters={userFilters}
          setFilters={setUserFilters}
          onSearch={onLoadUsers}
          onAdd={() => onCreate("user")}
          onView={onViewUser}
          onEdit={onEditUser}
          onArchive={onArchiveUser}
          onToggle={onToggleUser}
          onResetPassword={onResetUserPassword}
        />
      )}

      {!legacyLoading && view === "clients" && (
        <ClientsView
          actor={actor}
          clients={clients}
          users={users}
          filters={clientFilters}
          setFilters={setClientFilters}
          onSearch={onLoadClients}
          onAdd={() => onCreate("client")}
          onView={onViewClient}
          onEdit={onEditClient}
          onArchive={onArchiveClient}
        />
      )}

      {!legacyLoading && view === "visits" && (
        <VisitsView
          actor={actor}
          visits={visits}
          users={users}
          filters={visitFilters}
          setFilters={setVisitFilters}
          onSearch={onLoadVisits}
          onAdd={() => onCreate("visit")}
          onView={onViewVisit}
          onEdit={onEditVisit}
          onCancel={onCancelVisit}
        />
      )}

      {!legacyLoading && view === "followups" && (
        <FollowUpsView
          followUps={followUps}
          users={users}
          actor={actor}
          filters={followUpFilters}
          setFilters={setFollowUpFilters}
          onSearch={onLoadFollowUps}
          onView={onViewFollowUp}
          onEdit={onEditFollowUp}
          onUpdate={onUpdateFollowUp}
        />
      )}

      {!legacyLoading && view === "catalogs" && (
        <CatalogsView
          catalogs={catalogs}
          role={actor.role}
          filters={catalogFilters}
          setFilters={setCatalogFilters}
          onSearch={onLoadCatalogs}
          onView={onViewCatalog}
          onEdit={onEditCatalog}
          onCancel={onCancelCatalog}
          onReview={onReviewCatalog}
        />
      )}

      {!legacyLoading && view === "reports" && actor.permissions.includes("reports.view") && (
        <ReportsView
          dashboard={dashboard}
          clients={clients}
          visits={visits}
          catalogs={catalogs}
          api={api}
        />
      )}

      {view === "attendance" && (
        <AttendanceWorkspace actor={actor} api={api} notify={notify} />
      )}
      {view === "locations" && (
        <LocationWorkspace actor={actor} api={api} notify={notify} />
      )}
      {view === "chat" && (
        <ChatWorkspace actor={actor} api={api} notify={notify} />
      )}
      {view === "tasks" && (
        <TasksWorkspace actor={actor} api={api} notify={notify} />
      )}
      {view === "notifications" && (
        <NotificationsWorkspace actor={actor} api={api} notify={notify} />
      )}
      {view === "hr" && <HRWorkspace actor={actor} api={api} notify={notify} />}
      {view === "administration" && (
        <AdministrationWorkspace actor={actor} api={api} notify={notify} />
      )}
      {view === "audit" && (
        <AuditWorkspace actor={actor} api={api} notify={notify} />
      )}
      {!legacyLoading && view === "profile" && (
        <ProfileView
          key={`${actor.id}:${profile?.id ?? "loading"}`}
          actor={actor}
          profile={profile}
          onSubmit={onSubmitProfile}
        />
      )}
    </div>
  );
}
