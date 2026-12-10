"use client";

import { Building2 } from "lucide-react";
import type { FormEvent } from "react";
import type {
  ActionDialogState,
  Actor,
  CatalogDetails,
  CatalogRecord,
  ClientDetails,
  ClientRecord,
  ConfirmDialogState,
  DepartmentOption,
  FollowUpRecord,
  RoleOption,
  Toast,
  UserDetails,
  UserRecord,
  Visit,
} from "../../types";
import {
  Modal,
} from "../primitives";
import { ActionInputDialog, ConfirmationDialog } from "../dialogs";
import { UserActivityDetail, UserEditForm, UserForm } from "../../features/users";
import { ClientActivityDetail, ClientEditForm, ClientForm } from "../../features/clients";
import { VisitDetail, VisitEditForm, VisitForm } from "../../features/visits";
import { FollowUpDetail } from "../../features/followups";
import { CatalogActivityDetail, CatalogEditForm } from "../../features/catalogs";
import { formatDate, roleLabel } from "../../utils/formatters";

export type ModalName =
  | "user"
  | "userEdit"
  | "client"
  | "clientEdit"
  | "visit"
  | "visitEdit"
  | "catalogEdit"
  | "userDetail"
  | "clientDetail"
  | "catalogDetail"
  | "visitDetail"
  | "followUpDetail"
  | null;

export function AppModalLayer({
  modal,
  actor,
  users,
  clients,
  catalogs,
  roleOptions,
  departmentOptions,
  selectedUser,
  selectedClient,
  selectedVisit,
  selectedCatalog,
  selectedFollowUp,
  userDetails,
  clientDetails,
  catalogDetails,
  toast,
  confirmDialog,
  actionDialog,
  onCloseModal,
  onCreateClientFromVisit,
  onSubmitUser,
  onSubmitUserEdit,
  onSubmitClient,
  onSubmitClientEdit,
  onSubmitVisit,
  onSubmitVisitEdit,
  onSubmitCatalogEdit,
  onOpenVisit,
  onOpenFollowUp,
  onOpenCatalog,
  onOpenUserMovement,
  onUpdateFollowUp,
  onCloseConfirmation,
  onCloseActionInput,
}: {
  modal: ModalName;
  actor: Actor;
  users: UserRecord[];
  clients: ClientRecord[];
  catalogs: CatalogRecord[];
  roleOptions: RoleOption[];
  departmentOptions: DepartmentOption[];
  selectedUser: UserRecord | null;
  selectedClient: ClientRecord | null;
  selectedVisit: Visit | null;
  selectedCatalog: CatalogRecord | null;
  selectedFollowUp: FollowUpRecord | null;
  userDetails: UserDetails | null;
  clientDetails: ClientDetails | null;
  catalogDetails: CatalogDetails | null;
  toast: Toast;
  confirmDialog: ConfirmDialogState;
  actionDialog: ActionDialogState;
  onCloseModal: () => void;
  onCreateClientFromVisit: () => void;
  onSubmitUser: (event: FormEvent<HTMLFormElement>) => void;
  onSubmitUserEdit: (event: FormEvent<HTMLFormElement>) => void;
  onSubmitClient: (event: FormEvent<HTMLFormElement>) => void;
  onSubmitClientEdit: (event: FormEvent<HTMLFormElement>) => void;
  onSubmitVisit: (event: FormEvent<HTMLFormElement>) => void;
  onSubmitVisitEdit: (event: FormEvent<HTMLFormElement>) => void;
  onSubmitCatalogEdit: (event: FormEvent<HTMLFormElement>) => void;
  onOpenVisit: (visit: Visit) => void;
  onOpenFollowUp: (item: FollowUpRecord) => void;
  onOpenCatalog: (record: CatalogRecord) => void;
  onOpenUserMovement: (userId: string) => void;
  onUpdateFollowUp: (
    item: FollowUpRecord,
    status: "COMPLETED" | "CANCELLED",
  ) => void;
  onCloseConfirmation: (confirmed: boolean) => void;
  onCloseActionInput: (values: Record<string, string> | null) => void;
}) {
  return (
    <>
      {modal === "user" && (
        <Modal
          title="Add team member"
          subtitle="Create a secure Harrington employee profile."
          onClose={onCloseModal}
        >
          <UserForm
            actor={actor}
            users={users}
            roles={roleOptions}
            departments={departmentOptions}
            onSubmit={onSubmitUser}
          />
        </Modal>
      )}

      {modal === "userEdit" && selectedUser && (
        <Modal
          title="Edit team member"
          subtitle={`${selectedUser.employeeId} · employee profile update`}
          onClose={onCloseModal}
          wide
        >
          <UserEditForm
            actor={actor}
            user={selectedUser}
            users={users}
            roles={roleOptions}
            departments={departmentOptions}
            onSubmit={onSubmitUserEdit}
          />
        </Modal>
      )}

      {modal === "client" && (
        <Modal
          title="Create client profile"
          subtitle="Create the canonical client record first. Catalog distribution is captured later from the client visit form."
          onClose={onCloseModal}
          wide
        >
          <ClientForm actor={actor} users={users} onSubmit={onSubmitClient} />
        </Modal>
      )}

      {modal === "clientEdit" && selectedClient && (
        <Modal
          title="Edit client record"
          subtitle="Canonical identity checks run before updates are committed."
          onClose={onCloseModal}
          wide
        >
          <ClientEditForm
            actor={actor}
            users={users}
            client={selectedClient}
            onSubmit={onSubmitClientEdit}
          />
        </Modal>
      )}

      {modal === "visit" && (
        <Modal
          title="Record client visit"
          subtitle="Select an existing client, capture the visit and follow-up, then record whether a catalog was presented or distributed."
          onClose={onCloseModal}
          wide
        >
          {clients.some((client) => client.status === "ACTIVE") ? (
            <VisitForm
              actor={actor}
              clients={clients}
              users={users}
              onSubmit={onSubmitVisit}
            />
          ) : (
            <div className="visit-prerequisite" role="status">
              <span><Building2 size={24} aria-hidden="true" /></span>
              <h3>Create a client first</h3>
              <p>A visit must be linked to an active client profile. Create the client record, then return to record the visit.</p>
              <button className="primary-button" onClick={onCreateClientFromVisit}>Create client profile</button>
            </div>
          )}
        </Modal>
      )}

      {modal === "visitEdit" && selectedVisit && (
        <Modal
          title="Edit client visit"
          subtitle="Update visit, follow-up, and catalog visit details while preserving One Client, One Catalog history."
          onClose={onCloseModal}
          wide
        >
          <VisitEditForm
            actor={actor}
            clients={clients}
            users={users}
            visit={selectedVisit}
            onSubmit={onSubmitVisitEdit}
          />
        </Modal>
      )}

      {modal === "catalogEdit" && selectedCatalog && (
        <Modal
          title="Edit catalog request"
          subtitle={`${selectedCatalog.reference} · unresolved request details`}
          onClose={onCloseModal}
        >
          <CatalogEditForm
            record={selectedCatalog}
            onSubmit={onSubmitCatalogEdit}
          />
        </Modal>
      )}

      {modal === "userDetail" && selectedUser && (
        <Modal
          title="Employee activity profile"
          subtitle={`${selectedUser.employeeId} · ${roleLabel(selectedUser.role)}`}
          onClose={onCloseModal}
          wide
        >
          {userDetails ? (
            <UserActivityDetail
              details={userDetails}
              onVisit={onOpenVisit}
              onFollowUp={onOpenFollowUp}
              onOpenMovement={onOpenUserMovement}
            />
          ) : (
            <div className="detail-loading">
              Loading complete employee history…
            </div>
          )}
        </Modal>
      )}

      {modal === "clientDetail" && selectedClient && (
        <Modal
          title="Client 360° detail"
          subtitle={`${selectedClient.businessName} · complete client history`}
          onClose={onCloseModal}
          wide
        >
          {clientDetails ? (
            <ClientActivityDetail
              details={clientDetails}
              onVisit={onOpenVisit}
              onCatalog={(record) => {
                const catalog = catalogs.find((item) => item.id === record.id);
                if (catalog) onOpenCatalog(catalog);
              }}
            />
          ) : (
            <div className="detail-loading">Loading complete client history…</div>
          )}
        </Modal>
      )}

      {modal === "catalogDetail" && selectedCatalog && (
        <Modal
          title="Catalog request detail"
          subtitle={`${selectedCatalog.reference} · protected decision history`}
          onClose={onCloseModal}
          wide
        >
          {catalogDetails ? (
            <CatalogActivityDetail details={catalogDetails} />
          ) : (
            <div className="detail-loading">
              Loading catalog decision history…
            </div>
          )}
        </Modal>
      )}

      {modal === "visitDetail" && selectedVisit && (
        <Modal
          title="Visit details"
          subtitle={`${selectedVisit.clientName} · ${formatDate(selectedVisit.visitDate)}`}
          onClose={onCloseModal}
          wide
        >
          <VisitDetail visit={selectedVisit} />
        </Modal>
      )}

      {modal === "followUpDetail" && selectedFollowUp && (
        <Modal
          title="Follow-up details"
          subtitle={`${selectedFollowUp.clientName} · due ${formatDate(selectedFollowUp.dueDate)}`}
          onClose={onCloseModal}
        >
          <FollowUpDetail
            item={selectedFollowUp}
            onUpdate={onUpdateFollowUp}
          />
        </Modal>
      )}

      {toast && (
        <div className={`toast ${toast.type}`} role="status">
          <span>
            {toast.type === "success"
              ? "✓"
              : toast.type === "warning"
                ? "!"
                : "×"}
          </span>
          {toast.message}
        </div>
      )}

      {confirmDialog && (
        <ConfirmationDialog
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmLabel={confirmDialog.confirmLabel}
          tone={confirmDialog.tone}
          onClose={onCloseConfirmation}
        />
      )}

      {actionDialog && (
        <ActionInputDialog
          title={actionDialog.title}
          message={actionDialog.message}
          submitLabel={actionDialog.submitLabel}
          tone={actionDialog.tone}
          fields={actionDialog.fields}
          onClose={onCloseActionInput}
        />
      )}
    </>
  );
}
