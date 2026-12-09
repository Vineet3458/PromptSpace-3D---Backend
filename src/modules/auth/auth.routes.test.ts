import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { createApp } from "../../app.js";
import { connectDatabase, disconnectDatabase } from "../../config/database.js";
import { ProjectModel } from "../projects/project.model.js";
import { UserModel } from "./user.model.js";

const app = createApp();
let mongoServer: MongoMemoryServer;

describe("Auth API & session security", () => {
  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    const ok = await connectDatabase(mongoServer.getUri());
    expect(ok).toBe(true);
  }, 60_000);

  afterAll(async () => {
    await disconnectDatabase();
    if (mongoServer) {
      await mongoServer.stop();
    }
  });

  beforeEach(async () => {
    await Promise.all([UserModel.deleteMany({}), ProjectModel.deleteMany({})]);
  });

  it("registers a user, hashes password without exposing it, and authenticates /api/auth/me", async () => {
    const agent = request.agent(app);

    const regRes = await agent.post("/api/auth/register").send({
      name: "Alice Creator",
      email: "alice@example.com",
      password: "SuperSafePassword123"
    });

    expect(regRes.status).toBe(201);
    expect(regRes.body.user.email).toBe("alice@example.com");
    expect(regRes.body.user.passwordHash).toBeUndefined();
    expect(regRes.body.user.password).toBeUndefined();
    expect(regRes.headers["set-cookie"]?.[0]).toContain("HttpOnly");

    // Stored DB password must be hashed, never plaintext
    const dbUser = await UserModel.findOne({ email: "alice@example.com" }).select("+passwordHash");
    expect(dbUser?.passwordHash).toBeTruthy();
    expect(dbUser?.passwordHash).not.toBe("SuperSafePassword123");

    const meRes = await agent.get("/api/auth/me");
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.name).toBe("Alice Creator");

    const patchRes = await agent.patch("/api/auth/me").send({ name: "Alice Studio" });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.user.name).toBe("Alice Studio");
  });

  it("rejects duplicate emails, wrong passwords, and unauthenticated profile/project access", async () => {
    await request(app).post("/api/auth/register").send({
      name: "Alice",
      email: "alice@example.com",
      password: "Password123!"
    });

    const dupRes = await request(app).post("/api/auth/register").send({
      name: "Alice Two",
      email: "alice@example.com",
      password: "Password123!"
    });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe("EMAIL_IN_USE");

    const badLogin = await request(app).post("/api/auth/login").send({
      email: "alice@example.com",
      password: "WrongPassword"
    });
    expect(badLogin.status).toBe(401);
    expect(badLogin.body.error.code).toBe("INVALID_CREDENTIALS");

    const unauthMe = await request(app).get("/api/auth/me");
    expect(unauthMe.status).toBe(401);

    const unauthProjects = await request(app).get("/api/projects");
    expect(unauthProjects.status).toBe(401);
  });

  it("supports login and logout session cookie lifecycle", async () => {
    await request(app).post("/api/auth/register").send({
      name: "Bob",
      email: "bob@example.com",
      password: "BobPassword123!"
    });

    const agent = request.agent(app);
    const loginRes = await agent.post("/api/auth/login").send({
      email: "bob@example.com",
      password: "BobPassword123!"
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.email).toBe("bob@example.com");

    expect((await agent.get("/api/auth/me")).status).toBe(200);

    const logoutRes = await agent.post("/api/auth/logout");
    expect(logoutRes.status).toBe(200);

    expect((await agent.get("/api/auth/me")).status).toBe(401);
  });
});
