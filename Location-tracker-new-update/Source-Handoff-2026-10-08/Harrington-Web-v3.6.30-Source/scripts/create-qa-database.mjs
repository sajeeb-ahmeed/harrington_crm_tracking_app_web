import mysql from "mysql2/promise";

const rootPassword = process.env.MYSQL_ROOT_PASSWORD;
const qaUser = process.env.MYSQL_QA_USER?.trim() || "harrington_qa";
const qaPassword = process.env.MYSQL_QA_PASSWORD;

if (!rootPassword || !qaPassword) {
  console.error("MYSQL_ROOT_PASSWORD and MYSQL_QA_PASSWORD are required.");
  process.exit(1);
}
if (!/^[a-z0-9_]+$/i.test(qaUser)) throw new Error("MYSQL_QA_USER contains unsupported characters.");

const connection = await mysql.createConnection({
  host: "127.0.0.1",
  port: 3306,
  user: "root",
  password: rootPassword,
});

try {
  await connection.query(`
    CREATE DATABASE IF NOT EXISTS harrington_crm_qa
    CHARACTER SET utf8mb4
    COLLATE utf8mb4_unicode_ci
  `);

  for (const host of ["localhost", "127.0.0.1"]) {
    const account = `'${qaUser}'@'${host}'`;
    await connection.query(`CREATE USER IF NOT EXISTS ${account} IDENTIFIED BY ${connection.escape(qaPassword)}`);
    await connection.query(`ALTER USER ${account} IDENTIFIED BY ${connection.escape(qaPassword)}`);
    await connection.query(`GRANT ALL PRIVILEGES ON harrington_crm_qa.* TO ${account}`);
  }

  await connection.query("FLUSH PRIVILEGES");

  const [rows] = await connection.query(`
    SELECT User, Host
    FROM mysql.user
    WHERE User = ${connection.escape(qaUser)}
  `);

  console.log("QA database and user created successfully.");
  console.table(rows);
} finally {
  await connection.end();
}
