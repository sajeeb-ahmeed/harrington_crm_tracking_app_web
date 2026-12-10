import { randomUUID } from "node:crypto";
import { ActivityLog, CatalogAllocation, CatalogIssuance, CatalogRequest, Client, Credential, RefreshToken, User, Visit } from "@/db/models";
import { hashLocalPassword } from "@/lib/local-auth";
import { normalizeBusinessName, normalizeEmail, normalizePhone } from "@/lib/normalize";

const MS_DAY = 86_400_000;
const dateAgo = (days: number) => new Date(Date.now() - days * MS_DAY);
const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const dateFor = (year: number, month: number, day: number) => isoDate(new Date(Date.UTC(year, month, day, 6)));
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

const current = new Date();
const currentYear = current.getUTCFullYear();
const currentMonth = current.getUTCMonth();
const currentDay = current.getUTCDate();

const accounts = [
  {
    id: "usr-super", employeeId: "H-001", name: "Ayesha Rahman",
    email: process.env.SEED_SUPERADMIN_EMAIL || "superadmin@harrington.local",
    password: process.env.SEED_SUPERADMIN_PASSWORD || process.env.SEED_DEMO_PASSWORD || "",
    phone: "+8801711001001", location: "Gulshan", territory: "Bangladesh Operations", manager: null,
    designation: "Managing Director", department: "Executive Management",
    bio: "Executive sponsor for Harrington field operations, client governance, catalog policy, and national growth.",
    role: "SUPER_ADMIN", status: "ACTIVE", createdAt: dateAgo(520), lastActiveAt: dateAgo(0),
  },
  {
    id: "usr-admin", employeeId: "H-007", name: "Fahim Ahmed",
    email: process.env.SEED_ADMIN_EMAIL || "admin@harrington.local",
    password: process.env.SEED_ADMIN_PASSWORD || process.env.SEED_DEMO_PASSWORD || "",
    phone: "+8801711001007", location: "Banani", territory: "Dhaka Metro", manager: "Ayesha Rahman",
    designation: "Head of Sales Operations", department: "Sales Operations",
    bio: "Leads daily field execution, client quality, catalog exceptions, and representative performance.",
    role: "ADMIN", status: "ACTIVE", createdAt: dateAgo(390), lastActiveAt: dateAgo(0),
  },
  {
    id: "usr-admin-2", employeeId: "H-011", name: "Samiha Karim",
    email: "samiha.karim@harrington.local", password: process.env.SEED_DEMO_PASSWORD || "",
    phone: "+8801711001011", location: "Dhanmondi", territory: "Dhaka South", manager: "Ayesha Rahman",
    designation: "Client Operations Manager", department: "Client Operations",
    bio: "Coordinates client record quality, visit governance, follow-up assurance, and project support.",
    role: "ADMIN", status: "ACTIVE", createdAt: dateAgo(310), lastActiveAt: dateAgo(1),
  },
  {
    id: "usr-sales", employeeId: "H-021", name: "Nabila Chowdhury",
    email: process.env.SEED_SALES_EMAIL || "sales@harrington.local",
    password: process.env.SEED_SALES_PASSWORD || process.env.SEED_DEMO_PASSWORD || "",
    phone: "+8801711001021", location: "Gulshan", territory: "Gulshan - Banani", manager: "Fahim Ahmed",
    designation: "Senior Relationship Executive", department: "Field Sales",
    bio: "Supports architects, design studios, premium homeowners, and developers across Gulshan and Banani.",
    role: "SALES_USER", status: "ACTIVE", createdAt: dateAgo(250), lastActiveAt: dateAgo(0),
  },
  {
    id: "usr-imran", employeeId: "H-024", name: "Imran Hossain",
    email: "imran.hossain@harrington.local", password: process.env.SEED_DEMO_PASSWORD || "",
    phone: "+8801711001024", location: "Dhanmondi", territory: "Dhanmondi - Lalmatia", manager: "Samiha Karim",
    designation: "Project Sales Executive", department: "Field Sales",
    bio: "Develops specification opportunities with consultants, developers, and project procurement teams.",
    role: "SALES_USER", status: "ACTIVE", createdAt: dateAgo(220), lastActiveAt: dateAgo(0),
  },
  {
    id: "usr-farzana", employeeId: "H-028", name: "Farzana Akter",
    email: "farzana.akter@harrington.local", password: process.env.SEED_DEMO_PASSWORD || "",
    phone: "+8801711001028", location: "Uttara", territory: "Uttara - Airport", manager: "Fahim Ahmed",
    designation: "Design Channel Executive", department: "Field Sales",
    bio: "Manages design studios, residential projects, and hospitality opportunities in North Dhaka.",
    role: "SALES_USER", status: "ACTIVE", createdAt: dateAgo(205), lastActiveAt: dateAgo(1),
  },
  {
    id: "usr-mahmud", employeeId: "H-032", name: "Mahmud Hasan",
    email: "mahmud.hasan@harrington.local", password: process.env.SEED_DEMO_PASSWORD || "",
    phone: "+8801711001032", location: "Bashundhara", territory: "Bashundhara - Badda", manager: "Fahim Ahmed",
    designation: "Territory Sales Executive", department: "Field Sales",
    bio: "Supports developer, contractor, and homeowner relationships across the eastern Dhaka territory.",
    role: "SALES_USER", status: "ACTIVE", createdAt: dateAgo(180), lastActiveAt: dateAgo(0),
  },
  {
    id: "usr-rashid", employeeId: "H-036", name: "Rashidul Alam",
    email: "rashidul.alam@harrington.local", password: process.env.SEED_DEMO_PASSWORD || "",
    phone: "+8801711001036", location: "Tejgaon", territory: "Tejgaon - Mohakhali", manager: "Samiha Karim",
    designation: "Commercial Sales Executive", department: "Field Sales",
    bio: "Focuses on commercial, hospitality, contractor, and procurement relationships.",
    role: "SALES_USER", status: "ACTIVE", createdAt: dateAgo(160), lastActiveAt: dateAgo(2),
  },
  {
    id: "usr-pending", employeeId: "H-044", name: "Tasnim Jahan",
    email: "tasnim.jahan@harrington.local", password: process.env.SEED_DEMO_PASSWORD || "",
    phone: "+8801711001044", location: "Banani", territory: "Gulshan - Banani", manager: "Fahim Ahmed",
    designation: "Sales Executive", department: "Field Sales",
    bio: "Pending operational activation for the premium residential sales channel.",
    role: "SALES_USER", status: "PENDING", createdAt: dateAgo(8), lastActiveAt: null,
  },
  {
    id: "usr-inactive", employeeId: "H-016", name: "Adnan Kabir",
    email: "adnan.kabir@harrington.local", password: process.env.SEED_DEMO_PASSWORD || "",
    phone: "+8801711001016", location: "Mohakhali", territory: "Tejgaon - Mohakhali", manager: "Samiha Karim",
    designation: "Former Sales Executive", department: "Field Sales",
    bio: "Archived demonstration profile with preserved client and visit history.",
    role: "SALES_USER", status: "INACTIVE", createdAt: dateAgo(470), lastActiveAt: dateAgo(120),
  },
] as const;

const clientSeeds = [
  ["cli-001", "Lakeshore Developers Ltd.", "Tanvir Islam", "tanvir@lakeshoredev.com", "+8801812001001", "Gulshan", "Road 53, Gulshan 2, Dhaka", "Developer", "usr-sales"],
  ["cli-002", "Form & Function Studio", "Sadia Haque", "sadia@formfunction.studio", "+8801812001002", "Banani", "Road 11, Banani, Dhaka", "Architect", "usr-sales"],
  ["cli-003", "Terracotta Holdings", "Rafiq Alam", "rafiq@terracottaholdings.com", "+8801812001003", "Dhanmondi", "Satmasjid Road, Dhanmondi, Dhaka", "Developer", "usr-imran"],
  ["cli-004", "Northline Interiors", "Meher Noor", "meher@northline.design", "+8801812001004", "Uttara", "Sector 7, Uttara, Dhaka", "Interior Designer", "usr-farzana"],
  ["cli-005", "Riverstone Residences", "Naeem Kabir", "naeem@riverstoneres.com", "+8801812001005", "Bashundhara", "Block C, Bashundhara R/A, Dhaka", "Developer", "usr-mahmud"],
  ["cli-006", "Atelier Eleven", "Rumana Zaman", "rumana@ateliereleven.com", "+8801812001006", "Gulshan", "Gulshan Avenue, Dhaka", "Architect", "usr-sales"],
  ["cli-007", "Crescent Hotel Supply", "Iqbal Karim", "iqbal@crescentsupply.com", "+8801812001007", "Tejgaon", "Tejgaon I/A, Dhaka", "Hospitality", "usr-rashid"],
  ["cli-008", "Civic Build Partners", "Sumaiya Noor", "sumaiya@civicbuild.com", "+8801812001008", "Mohakhali", "DOHS Mohakhali, Dhaka", "Contractor", "usr-rashid"],
  ["cli-009", "Studio Latitude", "Arman Sayeed", "arman@studiolatitude.design", "+8801812001009", "Banani", "Kemal Ataturk Avenue, Banani", "Architect", "usr-sales"],
  ["cli-010", "Apex Habitat PLC", "Mushfiq Rahman", "mushfiq@apexhabitat.com", "+8801812001010", "Dhanmondi", "Road 27, Dhanmondi", "Developer", "usr-imran"],
  ["cli-011", "Northern Arc Design", "Tasmia Zarin", "tasmia@northernarc.design", "+8801812001011", "Uttara", "Sector 4, Uttara", "Interior Designer", "usr-farzana"],
  ["cli-012", "Eastbridge Properties", "Ahsan Habib", "ahsan@eastbridge.com", "+8801812001012", "Bashundhara", "Block D, Bashundhara", "Developer", "usr-mahmud"],
  ["cli-013", "Meridian Hospitality", "Sohana Islam", "sohana@meridianhospitality.com", "+8801812001013", "Gulshan", "Gulshan 1, Dhaka", "Hospitality", "usr-sales"],
  ["cli-014", "Urban Loom Interiors", "Anika Hossain", "anika@urbanloom.design", "+8801812001014", "Dhanmondi", "Road 8A, Dhanmondi", "Interior Designer", "usr-imran"],
  ["cli-015", "Skycourt Residences", "Rashed Mahmud", "rashed@skycourt.com", "+8801812001015", "Uttara", "Sector 13, Uttara", "Developer", "usr-farzana"],
  ["cli-016", "Bengal Project Works", "Fardin Ahmed", "fardin@bengalprojectworks.com", "+8801812001016", "Bashundhara", "Bashundhara Link Road", "Contractor", "usr-mahmud"],
  ["cli-017", "Axis Procurement", "Mahira Anwar", "mahira@axisprocurement.com", "+8801812001017", "Tejgaon", "Nabisco, Tejgaon", "Corporate", "usr-rashid"],
  ["cli-018", "Framehouse Architects", "Nafis Karim", "nafis@framehouse.design", "+8801812001018", "Mohakhali", "Mohakhali DOHS", "Architect", "usr-rashid"],
  ["cli-019", "Serene Living", "Nusrat Jahan", "nusrat@sereneliving.com", "+8801812001019", "Gulshan", "Road 71, Gulshan", "Premium Homeowner", "usr-sales"],
  ["cli-020", "Dwellcraft Studio", "Raihan Kabir", "raihan@dwellcraft.studio", "+8801812001020", "Dhanmondi", "Zigatola, Dhanmondi", "Architect", "usr-imran"],
  ["cli-021", "Altitude Hotels", "Sadia Rahman", "sadia@altitudehotels.com", "+8801812001021", "Uttara", "Airport Road, Uttara", "Hospitality", "usr-farzana"],
  ["cli-022", "Orchid Developments", "Mirza Hasan", "mirza@orchiddev.com", "+8801812001022", "Bashundhara", "Block K, Bashundhara", "Developer", "usr-mahmud"],
  ["cli-023", "Metroline Contractors", "Rubel Mia", "rubel@metrolinecontractors.com", "+8801812001023", "Tejgaon", "Tejgaon I/A", "Contractor", "usr-rashid"],
  ["cli-024", "Courtyard Concepts", "Tanjina Noor", "tanjina@courtyardconcepts.design", "+8801812001024", "Banani", "Road 17, Banani", "Interior Designer", "usr-sales"],
] as const;

const salesIds = ["usr-sales", "usr-imran", "usr-farzana", "usr-mahmud", "usr-rashid"];
const purposes = ["Project specification", "Product presentation", "Design consultation", "Sample review", "Site measurement", "Relationship visit", "Commercial discussion"];
const products = ["Smart commodes and concealed systems", "Art basins and basin mixers", "Kitchen sinks and mixers", "Rain showers and accessories", "Bathtubs and wellness collection", "Wall-hung sanitaryware", "Premium faucets and finishes"];
const notes = [
  "Decision makers reviewed product dimensions, finishes, and installation requirements.",
  "The client requested a consolidated specification and commercial proposal.",
  "Finish samples were reviewed and the preferred direction was documented.",
  "Project timeline, quantities, and delivery expectations were discussed.",
  "Technical questions were recorded for the product and installation teams.",
  "The relationship visit confirmed upcoming opportunities and next actions.",
];

export async function seedDatabase({ resetPasswords = false }: { resetPasswords?: boolean } = {}): Promise<void> {
  for (const account of accounts) {
    const { password, ...profile } = account;
    if (password.length < 12 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) {
      throw new Error("Strong SEED_*_PASSWORD values are required before demo seeding.");
    }
    await User.updateOne(
      { id: account.id },
      { $setOnInsert: { ...profile, email: normalizeEmail(account.email), phone: normalizePhone(account.phone), normalizedPhone: normalizePhone(account.phone), role: account.role, status: account.status } },
      { upsert: true },
    );
    const credentialExists = await Credential.exists({ userId: account.id });
    if (!credentialExists || resetPasswords) {
      const credential = await hashLocalPassword(password);
      await Credential.updateOne(
        { userId: account.id },
        { $set: { email: normalizeEmail(account.email), passwordHash: credential.hash, passwordSalt: credential.salt, failedLoginCount: 0, lockedUntil: null, lastFailedLoginAt: null, passwordChangedAt: new Date() } },
        { upsert: true },
      );
    }
  }

  for (const [index, seed] of clientSeeds.entries()) {
    const [id, businessName, contactName, email, phone, location, address, businessType, ownerUserId] = seed;
    const clientType = index % 4 === 0 ? "Active Project" : index % 4 === 1 ? "Qualified Prospect" : index % 4 === 2 ? "Specification Partner" : "Relationship Client";
    await Client.updateOne(
      { id },
      { $setOnInsert: {
        id,
        businessName,
        normalizedName: normalizeBusinessName(businessName),
        contactName,
        contactDesignation: businessType === "Premium Homeowner" ? "Property Owner" : index % 3 === 0 ? "Managing Director" : index % 3 === 1 ? "Lead Designer" : "Project Manager",
        email: normalizeEmail(email),
        normalizedEmail: normalizeEmail(email),
        phone: normalizePhone(phone),
        normalizedPhone: normalizePhone(phone),
        location,
        address,
        businessType,
        clientType,
        website: `https://${email.split("@")[1]}`,
        notes: `Canonical client profile created before any catalog activity. Relationship owner: ${ownerUserId}.`,
        ownerUserId,
        status: "ACTIVE",
        createdAt: dateAgo(90),
      } },
      { upsert: true },
    );
  }

  const catalogVisitRows: Array<Record<string, unknown>> = [];

  // Visit-based catalog distributions for twelve canonical clients.
  // Every allocation is tied to a completed client visit; client creation itself never assigns a catalog.
  for (let index = 1; index <= 12; index += 1) {
    const suffix = String(index).padStart(3, "0");
    const id = `req-${suffix}`;
    const clientId = `cli-${suffix}`;
    const requestedBy = salesIds[(index - 1) % salesIds.length];
    const reference = `HCT-${String(currentYear).slice(-2)}-${String(7000 + index)}`;
    const issuanceId = `iss-${suffix}`;
    const catalogCode = `CAT-${String(currentYear).slice(-2)}-${String(index).padStart(4, "0")}`;
    const visitId = `vis-catalog-${suffix}`;
    const catalogType = index % 3 === 0 ? "Kitchen Collection 2026" : index % 3 === 1 ? "Signature Collection 2026" : "Commercial Projects 2026";
    const visitDate = isoDate(dateAgo(69 - index));
    const clientSeed = clientSeeds[index - 1];
    catalogVisitRows.push({
      id: visitId,
      clientId,
      userId: requestedBy,
      visitDate,
      title: `Catalog distribution · ${clientSeed[1]}`,
      purpose: index % 2 ? "Project selection" : "Design specification",
      outcome: "Catalog distributed and client requirements recorded",
      products: index % 3 === 0 ? "Kitchenware collection" : "Bathware and project collection",
      notes: "Client profile was selected from MySQL before the visit. The catalog handover was confirmed during this completed field visit.",
      visitedWithCatalog: true,
      catalogAction: "DISTRIBUTED",
      catalogType,
      catalogCode,
      catalogReceiver: clientSeed[2],
      catalogDistributionNote: "Original catalog received during the client visit.",
      catalogDistributedAt: dateAgo(69 - index),
      nextAction: "Follow up on shortlisted products and specification requirements",
      followUpDate: isoDate(dateAgo(62 - index)),
      followUpStatus: "COMPLETED",
      followUpCompletedAt: dateAgo(60 - index),
      followUpCompletionNote: "Product shortlist and next project step confirmed.",
      status: "COMPLETED",
      location: clientSeed[5],
      createdAt: dateAgo(70 - index),
      updatedAt: dateAgo(60 - index),
    });
    await CatalogRequest.updateOne({ id }, { $setOnInsert: { id, reference, clientId, requestedBy, visitId, distributionSource: "CLIENT_VISIT", catalogType, purpose: index % 2 ? "Project selection" : "Design specification", status: "ISSUED", resolutionNote: "One Client, One Catalog verified and distributed from the completed client visit", resolvedAt: dateAgo(69 - index), createdAt: dateAgo(70 - index) } }, { upsert: true });
    await CatalogIssuance.updateOne({ id: issuanceId }, { $setOnInsert: { id: issuanceId, clientId, requestId: id, visitId, catalogCode, issuedBy: requestedBy, isReplacement: false, receiverName: clientSeed[2], distributionNote: "Original catalog received during the linked client visit.", status: "ACTIVE", issuedAt: dateAgo(69 - index) } }, { upsert: true });
    await CatalogAllocation.updateOne({ clientId }, { $setOnInsert: { clientId, currentIssuanceId: issuanceId, catalogCode, sourceVisitId: visitId, allocatedAt: dateAgo(69 - index), updatedAt: dateAgo(69 - index) } }, { upsert: true });
  }

  const exceptionRequests = [
    ["req-hold-01", "HCT-HOLD-01", "cli-013", "usr-sales", "Signature Collection 2026", "Potential new hotel project", "HOLD", "Similar business name and location require Admin verification", null],
    ["req-block-01", "HCT-BLOCK-01", "cli-001", "usr-sales", "Signature Collection 2026", "Additional project copy", "BLOCKED", "Canonical client already has an active catalog allocation", null],
    ["req-duplicate-01", "HCT-DUP-01", "cli-002", "usr-sales", "Kitchen Collection 2026", "Second studio request", "CONFIRMED_DUPLICATE", "Email and phone matched an existing client", "Admin confirmed the existing canonical record"],
    ["req-reject-01", "HCT-REJ-01", "cli-017", "usr-rashid", "Commercial Projects 2026", "Unverified procurement request", "REJECTED", null, "Request did not meet catalog distribution policy"],
    ["req-cancel-01", "HCT-CAN-01", "cli-020", "usr-imran", "Signature Collection 2026", "Early-stage design inquiry", "CANCELLED", null, "Sales User cancelled after the client deferred the project"],
  ] as const;
  for (const [id, reference, clientId, requestedBy, catalogType, purpose, status, duplicateReason, resolutionNote] of exceptionRequests) {
    await CatalogRequest.updateOne({ id }, { $setOnInsert: { id, reference, clientId, requestedBy, visitId: null, distributionSource: "LEGACY_APPLICATION", catalogType, purpose, status, duplicateReason, resolutionNote, resolvedAt: ["HOLD", "BLOCKED"].includes(status) ? null : dateAgo(4), createdAt: dateAgo(8) } }, { upsert: true });
  }

  // A full original + replacement workflow with protected history.
  await CatalogRequest.updateOne({ id: "req-replacement-01" }, { $setOnInsert: { id: "req-replacement-01", reference: "HCT-REP-01", clientId: "cli-005", requestedBy: "usr-mahmud", visitId: null, distributionSource: "LEGACY_APPLICATION", catalogType: "Signature Collection 2026", purpose: "Damaged catalog replacement", status: "REPLACEMENT_ISSUED", resolutionNote: "Approved controlled replacement after damage evidence review", resolvedAt: dateAgo(2), createdAt: dateAgo(4) } }, { upsert: true });
  await CatalogIssuance.updateOne({ id: "iss-005" }, { $set: { status: "REPLACED" } });
  await CatalogIssuance.updateOne({ id: "iss-replacement-01" }, { $setOnInsert: { id: "iss-replacement-01", clientId: "cli-005", requestId: "req-replacement-01", visitId: null, catalogCode: `REP-${String(currentYear).slice(-2)}-0001`, issuedBy: "usr-admin", isReplacement: true, replacementReason: "Damaged catalog replaced through controlled approval", status: "ACTIVE", issuedAt: dateAgo(2) } }, { upsert: true });
  await CatalogAllocation.updateOne({ clientId: "cli-005" }, { $set: { currentIssuanceId: "iss-replacement-01", catalogCode: `REP-${String(currentYear).slice(-2)}-0001`, sourceVisitId: null, updatedAt: dateAgo(2) }, $setOnInsert: { allocatedAt: dateAgo(75) } }, { upsert: true });

  const visitRows: Array<Record<string, unknown>> = [...catalogVisitRows];
  // Rich annual data: every month has each representative and every workflow status.
  for (let month = 0; month < 12; month += 1) {
    for (let repIndex = 0; repIndex < salesIds.length; repIndex += 1) {
      for (let sequence = 0; sequence < 2; sequence += 1) {
        const day = Math.min(4 + repIndex * 4 + sequence * 8, daysInMonth(currentYear, month));
        const statusCycle = (month + repIndex + sequence) % 4;
        const status = statusCycle === 0 ? "COMPLETED" : statusCycle === 1 ? "FOLLOW_UP" : statusCycle === 2 ? "PLANNED" : "CANCELLED";
        const clientNumber = ((month * 3 + repIndex * 2 + sequence) % clientSeeds.length) + 1;
        const clientId = `cli-${String(clientNumber).padStart(3, "0")}`;
        visitRows.push({
          id: `vis-${currentYear}-${String(month + 1).padStart(2, "0")}-${repIndex + 1}-${sequence + 1}`,
          clientId,
          userId: salesIds[repIndex],
          visitDate: dateFor(currentYear, month, day),
          title: `${purposes[(month + repIndex + sequence) % purposes.length]} · ${clientSeeds[clientNumber - 1][1]}`,
          purpose: purposes[(month + repIndex + sequence) % purposes.length],
          outcome: status === "COMPLETED" ? "Positive" : status === "FOLLOW_UP" ? "Follow-up required" : status === "PLANNED" ? "Planned" : "Cancelled by client",
          products: products[(month + repIndex + sequence) % products.length],
          notes: notes[(month + repIndex + sequence) % notes.length],
          visitedWithCatalog: (month + repIndex + sequence) % 3 === 0,
          catalogAction: (month + repIndex + sequence) % 3 === 0 ? "PRESENTED" : "NONE",
          catalogType: (month + repIndex + sequence) % 3 === 0 ? "Harrington Product Catalog" : null,
          catalogCode: null,
          catalogReceiver: null,
          catalogDistributionNote: (month + repIndex + sequence) % 3 === 0 ? "Catalog carried and presented; no catalog allocated." : null,
          catalogDistributedAt: null,
          nextAction: status === "FOLLOW_UP" ? "Share updated specification and confirm the decision meeting" : null,
          followUpDate: status === "FOLLOW_UP" ? dateFor(currentYear, month, Math.min(day + 5, daysInMonth(currentYear, month))) : null,
          followUpStatus: status === "FOLLOW_UP" ? "OPEN" : null,
          status,
          location: clientSeeds[clientNumber - 1][5],
          createdAt: new Date(Date.UTC(currentYear, month, Math.max(1, day - 2), 8)),
        });
      }
    }
  }

  // The running month has visible activity on every date, plus selected dates with multiple representatives.
  for (let day = 1; day <= daysInMonth(currentYear, currentMonth); day += 1) {
    const repIndex = (day - 1) % salesIds.length;
    const clientNumber = ((day - 1) % clientSeeds.length) + 1;
    const future = day > currentDay;
    const status = future ? "PLANNED" : day % 7 === 0 ? "CANCELLED" : day % 4 === 0 ? "FOLLOW_UP" : "COMPLETED";
    visitRows.push({
      id: `vis-running-${currentYear}-${String(currentMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      clientId: `cli-${String(clientNumber).padStart(3, "0")}`,
      userId: salesIds[repIndex],
      visitDate: dateFor(currentYear, currentMonth, day),
      title: `${purposes[day % purposes.length]} · ${clientSeeds[clientNumber - 1][1]}`,
      purpose: purposes[day % purposes.length],
      outcome: status === "PLANNED" ? "Planned" : status === "FOLLOW_UP" ? "Follow-up required" : status === "CANCELLED" ? "Client unavailable" : "Positive",
      products: products[day % products.length],
      notes: future ? "Planned agenda prepared with client history and product focus." : notes[day % notes.length],
      visitedWithCatalog: day % 3 === 0,
      catalogAction: day % 3 === 0 ? "PRESENTED" : "NONE",
      catalogType: day % 3 === 0 ? "Harrington Product Catalog" : null,
      catalogCode: null,
      catalogReceiver: null,
      catalogDistributionNote: day % 3 === 0 ? "Catalog presented during the visit; no distribution recorded." : null,
      catalogDistributedAt: null,
      nextAction: status === "FOLLOW_UP" ? "Confirm samples, quantities, and next commercial step" : null,
      followUpDate: status === "FOLLOW_UP" ? dateFor(currentYear, currentMonth, Math.min(day + 3, daysInMonth(currentYear, currentMonth))) : null,
      followUpStatus: status === "FOLLOW_UP" ? "OPEN" : null,
      status,
      location: clientSeeds[clientNumber - 1][5],
      createdAt: new Date(Date.UTC(currentYear, currentMonth, Math.max(1, day - 1), 9)),
    });
    if (day % 5 === 0) {
      const secondRep = (repIndex + 2) % salesIds.length;
      const secondClient = ((clientNumber + 7) % clientSeeds.length) + 1;
      visitRows.push({
        id: `vis-running-extra-${currentYear}-${String(currentMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
        clientId: `cli-${String(secondClient).padStart(3, "0")}`,
        userId: salesIds[secondRep], visitDate: dateFor(currentYear, currentMonth, day),
        title: `Executive project review · ${clientSeeds[secondClient - 1][1]}`,
        purpose: "Project specification", outcome: future ? "Planned" : "Positive",
        products: "Complete bathware and kitchenware package",
        notes: future ? "Executive review agenda prepared." : "Project scope, quantities, design intent, and delivery timeline reviewed.",
        visitedWithCatalog: day % 10 === 0,
        catalogAction: day % 10 === 0 ? "PRESENTED" : "NONE",
        catalogType: day % 10 === 0 ? "Commercial Projects 2026" : null,
        catalogCode: null,
        catalogReceiver: null,
        catalogDistributionNote: day % 10 === 0 ? "Commercial catalog presented for review; no handover." : null,
        catalogDistributedAt: null,
        nextAction: null, followUpDate: null, followUpStatus: null,
        status: future ? "PLANNED" : "COMPLETED", location: clientSeeds[secondClient - 1][5],
        createdAt: new Date(Date.UTC(currentYear, currentMonth, Math.max(1, day - 1), 10)),
      });
    }
  }

  for (const visit of visitRows) {
    // Some seeded visit rows intentionally carry historical `updatedAt` values.
    // Disable Mongoose query timestamps for this upsert so it does not also add
    // `$set.updatedAt`, which would conflict with `$setOnInsert.updatedAt` in MySQL.
    await Visit.updateOne(
      { id: visit.id },
      { $setOnInsert: visit },
      { upsert: true, timestamps: false },
    );
  }

  const activitySeeds = [
    ["act-system-seed", "usr-super", "SYSTEM_SEEDED", "system", "seed-v14", "Rich MySQL demonstration data initialized for every workflow"],
    ["act-user-create", "usr-super", "USER_CREATED", "user", "usr-rashid", "Created Commercial Sales Executive profile for Rashidul Alam"],
    ["act-client-create", "usr-sales", "CLIENT_CREATED", "client", "cli-019", "Registered Serene Living as a canonical premium homeowner client"],
    ["act-catalog-issue", "usr-admin", "CATALOG_ISSUED", "catalog_request", "req-001", "Issued a protected catalog allocation to Lakeshore Developers Ltd."],
    ["act-catalog-hold", "usr-admin-2", "CATALOG_HELD", "catalog_request", "req-hold-01", "Held a potential duplicate catalog request for Admin verification"],
    ["act-catalog-replace", "usr-admin", "CATALOG_REPLACED", "catalog_request", "req-replacement-01", "Approved and issued a controlled replacement catalog"],
    ["act-visit-complete", "usr-sales", "VISIT_COMPLETED", "visit", `vis-running-${currentYear}-${String(currentMonth + 1).padStart(2, "0")}-${String(Math.max(1, currentDay - 1)).padStart(2, "0")}`, "Completed client visit and synchronized the full report"],
    ["act-followup", "usr-imran", "FOLLOW_UP_CREATED", "visit", `vis-running-${currentYear}-${String(currentMonth + 1).padStart(2, "0")}-04`, "Created a follow-up with an assigned due date"],
    ["act-profile", "usr-farzana", "PROFILE_UPDATED", "user", "usr-farzana", "Updated professional profile and territory details"],
  ] as const;
  for (const [id, actorUserId, action, entityType, entityId, detail] of activitySeeds) {
    await ActivityLog.updateOne({ id }, { $setOnInsert: { id, actorUserId, action, entityType, entityId, detail, createdAt: dateAgo(Math.max(0, activitySeeds.length - activitySeeds.findIndex((item) => item[0] === id) - 1)) } }, { upsert: true });
  }
}

export async function resetUserPassword(email: string, password: string): Promise<void> {
  const normalizedEmail = normalizeEmail(email);
  const user = await User.findOne({ email: normalizedEmail }).lean();
  if (!user) throw new Error(`No user found for ${normalizedEmail}`);
  const credential = await hashLocalPassword(password);
  const invalidatedAt = new Date();
  await Promise.all([
    Credential.updateOne(
      { userId: user.id },
      { $set: { email: normalizedEmail, passwordHash: credential.hash, passwordSalt: credential.salt, failedLoginCount: 0, lockedUntil: null, lastFailedLoginAt: null, passwordChangedAt: invalidatedAt } },
      { upsert: true },
    ),
    User.updateOne({ id: user.id }, { $set: { sessionInvalidBefore: invalidatedAt }, $inc: { sessionVersion: 1 } }),
    RefreshToken.updateMany({ userId: user.id, revokedAt: null }, { $set: { revokedAt: invalidatedAt } }),
  ]);
  await ActivityLog.create({ id: randomUUID(), actorUserId: user.id, action: "PASSWORD_RESET", entityType: "user", entityId: user.id, detail: "Development password reset; all active sessions were invalidated." });
}
