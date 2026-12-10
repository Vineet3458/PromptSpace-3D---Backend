import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { createApp } from "../../app.js";
import { connectDatabase, disconnectDatabase } from "../../config/database.js";
import { UserModel } from "../auth/user.model.js";
import { ProjectModel } from "./project.model.js";

const app = createApp();
let mongoServer: MongoMemoryServer;

const VALID_SCENE = {
  schemaVersion: 1,
  starterMode: "sample-room",
  selectedId: "cube-1",
  nodes: [
    {
      id: "group-1",
      name: "Starter Group",
      kind: "group",
      parentId: null,
      visible: true,
      locked: false,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1]
    },
    {
      id: "cube-1",
      name: "Studio Cube",
      kind: "mesh",
      primitive: "box",
      parentId: "group-1",
      visible: true,
      locked: false,
      position: [0, 0.55, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      dimensions: "1.1m × 1.1m × 1.1m",
      material: {
        color: "#14b8a6",
        roughness: 0.35,
        metalness: 0.15,
        label: "Teal Matte"
      }
    }
  ]
};

async function createAuthenticatedAgent(name: string, email: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/register").send({
    name,
    email,
    password: "TestPassword123!"
  });
  expect(res.status).toBe(201);
  return agent;
}

describe("Projects API & authenticated MongoDB persistence", () => {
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
    await Promise.all([ProjectModel.deleteMany({}), UserModel.deleteMany({})]);
  });

  it("reports healthy status and serves OpenAPI docs JSON", async () => {
    const healthRes = await request(app).get("/api/health");
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.database).toBe("connected");

    const docsRes = await request(app).get("/api/docs.json");
    expect(docsRes.status).toBe(200);
    expect(docsRes.body.openapi).toBe("3.0.3");
    expect(docsRes.body.paths["/api/auth/login"]).toBeDefined();
  });

  it("performs create, list, get, update, and delete CRUD for the authenticated owner", async () => {
    const alice = await createAuthenticatedAgent("Alice", "alice@example.com");

    const createRes = await alice.post("/api/projects").send({
      projectId: "alice-studio",
      name: "Alice Studio",
      category: "Interior",
      description: "Test studio",
      scene: VALID_SCENE
    });

    expect(createRes.status).toBe(201);
    expect(createRes.body.project.projectId).toBe("alice-studio");
    expect(createRes.body.project.objectCount).toBe(2);

    const listRes = await alice.get("/api/projects");
    expect(listRes.status).toBe(200);
    expect(listRes.body.projects).toHaveLength(1);
    expect(listRes.body.projects[0].name).toBe("Alice Studio");

    const getRes = await alice.get("/api/projects/alice-studio");
    expect(getRes.status).toBe(200);
    expect(getRes.body.project.scene.nodes).toHaveLength(2);

    const updateRes = await alice.put("/api/projects/alice-studio").send({
      name: "Alice Renamed Studio",
      scene: {
        ...VALID_SCENE,
        nodes: VALID_SCENE.nodes.map((node) =>
          node.id === "cube-1" ? { ...node, position: [2, 0.55, -1] } : node
        )
      }
    });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.project.name).toBe("Alice Renamed Studio");
    expect(updateRes.body.project.scene.nodes[1].position).toEqual([2, 0.55, -1]);

    const delRes = await alice.delete("/api/projects/alice-studio");
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);

    const afterDelRes = await alice.get("/api/projects/alice-studio");
    expect(afterDelRes.status).toBe(404);
  });

  it("enforces project ownership between two authenticated users and blocks unauthenticated requests", async () => {
    const alice = await createAuthenticatedAgent("Alice", "alice@example.com");
    const bob = await createAuthenticatedAgent("Bob", "bob@example.com");

    await alice
      .post("/api/projects")
      .send({ projectId: "private-scene", name: "Private Scene", scene: VALID_SCENE });

    // Unauthenticated user gets 401
    expect((await request(app).get("/api/projects/private-scene")).status).toBe(401);

    // Bob gets empty list and 403 on Alice's private project
    const bobList = await bob.get("/api/projects");
    expect(bobList.status).toBe(200);
    expect(bobList.body.projects).toHaveLength(0);

    const bobGet = await bob.get("/api/projects/private-scene");
    expect(bobGet.status).toBe(403);
    expect(bobGet.body.error.code).toBe("FORBIDDEN");

    const bobPut = await bob.put("/api/projects/private-scene").send({ name: "Hijacked" });
    expect(bobPut.status).toBe(403);

    const bobDelete = await bob.delete("/api/projects/private-scene");
    expect(bobDelete.status).toBe(403);
  });

  it("rejects invalid transforms, hierarchy cycles, duplicate project IDs, and embedded binary blobs", async () => {
    const alice = await createAuthenticatedAgent("Alice", "alice@example.com");

    const badScale = await alice.post("/api/projects").send({
      name: "Bad Scale",
      scene: {
        ...VALID_SCENE,
        nodes: [{ ...VALID_SCENE.nodes[0]! }, { ...VALID_SCENE.nodes[1]!, scale: [0, 1, 1] }]
      }
    });
    expect(badScale.status).toBe(400);
    expect(badScale.body.error.code).toBe("VALIDATION_ERROR");

    const cycleRes = await alice.post("/api/projects").send({
      name: "Cycle Scene",
      scene: {
        ...VALID_SCENE,
        nodes: [{ ...VALID_SCENE.nodes[0]!, parentId: "group-1" }]
      }
    });
    expect(cycleRes.status).toBe(400);
    expect(cycleRes.body.error.code).toBe("INVALID_HIERARCHY");

    const binaryRes = await alice.post("/api/projects").send({
      name: "Binary Blob Scene",
      description: "data:model/gltf-binary;base64,AAAA"
    });
    expect(binaryRes.status).toBe(400);
    expect(binaryRes.body.error.code).toBe("BINARY_ASSET_NOT_ALLOWED");

    await alice.post("/api/projects").send({ projectId: "dup-id", name: "First" });
    const dupRes = await alice.post("/api/projects").send({ projectId: "dup-id", name: "Second" });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe("PROJECT_ALREADY_EXISTS");
  });

  it("persists and restores GLB asset nodes with license and source metadata", async () => {
    const alice = await createAuthenticatedAgent("Alice", "alice@example.com");

    const createRes = await alice.post("/api/projects").send({
      projectId: "asset-studio",
      name: "Asset Studio",
      scene: {
        schemaVersion: 1,
        starterMode: "sample-room",
        selectedId: "asset-desk-1",
        nodes: [
          {
            id: "asset-desk-1",
            name: "Modular Studio Desk",
            kind: "asset",
            parentId: null,
            visible: true,
            locked: false,
            position: [1, 0, 2],
            rotation: [0, 0.5, 0],
            scale: [1, 1, 1],
            assetId: "asset-studio-desk",
            modelUrl: "/assets/models/studio-desk.glb",
            format: "glb",
            dimensions: "1.6m × 0.77m × 0.78m",
            source: "PromptSpace 3D Starter Pack (Self-hosted GLB)",
            license: "CC0-1.0",
            attribution: "Authored for PromptSpace 3D (CC0 1.0 Universal)"
          }
        ]
      }
    });

    expect(createRes.status).toBe(201);
    expect(createRes.body.project.scene.nodes[0]).toMatchObject({
      kind: "asset",
      assetId: "asset-studio-desk",
      modelUrl: "/assets/models/studio-desk.glb",
      license: "CC0-1.0"
    });

    const getRes = await alice.get("/api/projects/asset-studio");
    expect(getRes.status).toBe(200);
    expect(getRes.body.project.scene.nodes[0].attribution).toContain("CC0");

    const badUrlRes = await alice.post("/api/projects").send({
      name: "Bad Asset URL",
      scene: {
        schemaVersion: 1,
        starterMode: "blank",
        selectedId: null,
        nodes: [
          {
            ...createRes.body.project.scene.nodes[0],
            id: "asset-bad",
            modelUrl: "javascript:alert(1)"
          }
        ]
      }
    });
    expect(badUrlRes.status).toBe(400);
    expect(badUrlRes.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("persists customized material, lighting, environment, and camera properties across save/load", async () => {
    const alice = await createAuthenticatedAgent("Alice", "alice@example.com");

    const createRes = await alice.post("/api/projects").send({
      projectId: "visual-polish-room",
      name: "Visual Polish Room",
      scene: {
        schemaVersion: 1,
        starterMode: "sample-room",
        selectedId: "mesh-hero",
        nodes: [
          {
            id: "mesh-hero",
            name: "Hero Sphere",
            kind: "mesh",
            parentId: null,
            visible: true,
            locked: false,
            position: [0, 1, 0],
            rotation: [0, 0, 0],
            scale: [1, 1, 1],
            primitive: "sphere",
            dimensions: "1.2m diameter",
            material: { color: "#d4a24c", roughness: 0.24, metalness: 0.9, label: "Anodized Brass" }
          }
        ],
        environment: {
          backgroundColor: "#120e16",
          groundColor: "#1b1424",
          fogEnabled: false,
          fogColor: "#120e16",
          fogNear: 15,
          fogFar: 40
        },
        lighting: {
          ambient: { enabled: true, color: "#fed7aa", intensity: 0.35 },
          hemisphere: {
            enabled: true,
            skyColor: "#fbbf24",
            groundColor: "#1e1b4b",
            intensity: 0.45
          },
          keyLight: {
            type: "spot",
            enabled: true,
            color: "#fbbf24",
            intensity: 2.2,
            position: [4.5, 7.5, 4.5],
            castShadow: true
          },
          fillLight: { enabled: false, color: "#818cf8", intensity: 0.2, position: [-5, 4, -4] }
        },
        camera: {
          projection: "orthographic",
          fov: 38,
          orthoZoom: 95,
          preset: "top",
          position: [0.01, 9.5, 0.01],
          target: [0, 0, 0]
        }
      }
    });

    expect(createRes.status).toBe(201);
    const getRes = await alice.get("/api/projects/visual-polish-room");
    expect(getRes.status).toBe(200);
    expect(getRes.body.project.scene.nodes[0].material.label).toBe("Anodized Brass");
    expect(getRes.body.project.scene.environment.backgroundColor).toBe("#120e16");
    expect(getRes.body.project.scene.lighting.keyLight.type).toBe("spot");
    expect(getRes.body.project.scene.camera.projection).toBe("orthographic");
    expect(getRes.body.project.scene.camera.preset).toBe("top");
  });

  it("persists named versions, caps history size, enforces ownership, and restores non-destructively", async () => {
    const alice = request.agent(app);
    await alice.post("/api/auth/register").send({
      name: "Alice",
      email: "alice-ver@example.com",
      password: "Password123!"
    });

    const bob = request.agent(app);
    await bob.post("/api/auth/register").send({
      name: "Bob",
      email: "bob-ver@example.com",
      password: "Password123!"
    });

    const createRes = await alice.post("/api/projects").send({
      projectId: "versioned-studio",
      name: "Versioned Studio",
      category: "Interior",
      scene: VALID_SCENE
    });
    expect(createRes.status).toBe(201);

    // Save Version 1 ("Starter Studio")
    const v1Res = await alice.post("/api/projects/versioned-studio/versions").send({
      label: "Starter Studio"
    });
    expect(v1Res.status).toBe(201);
    const v1Id = v1Res.body.version.versionId as string;
    expect(v1Res.body.version.objectCount).toBe(2);

    // Mutate project to have only 1 renamed node (Version 2 current active state)
    const updateRes = await alice.put("/api/projects/versioned-studio").send({
      scene: {
        ...VALID_SCENE,
        selectedId: "cube-1",
        nodes: [{ ...VALID_SCENE.nodes[1]!, parentId: null, name: "Edited Hero Cube" }]
      }
    });
    expect(updateRes.status).toBe(200);

    // Bob cannot list or restore Alice's versions
    const bobList = await bob.get("/api/projects/versioned-studio/versions");
    expect(bobList.status).toBe(403);
    const bobRestore = await bob.post(`/api/projects/versioned-studio/versions/${v1Id}/restore`);
    expect(bobRestore.status).toBe(403);

    // Alice restores Starter Studio -> auto-backup of "Edited Hero Cube" MUST be created first!
    const restoreRes = await alice.post(`/api/projects/versioned-studio/versions/${v1Id}/restore`);
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body.project.scene.nodes).toHaveLength(2);
    expect(restoreRes.body.backupVersion.kind).toBe("auto");
    expect(restoreRes.body.backupVersion.objectCount).toBe(1);
    expect(restoreRes.body.backupVersion.label).toContain("Auto-backup");

    // Verify list omits heavy scene nodes arrays and contains both Starter Studio + Auto-backup
    const listRes = await alice.get("/api/projects/versioned-studio/versions");
    expect(listRes.status).toBe(200);
    expect(listRes.body.versions).toHaveLength(2);
    expect(listRes.body.versions[0].scene).toBeUndefined();

    // Verify cap enforcement (MAX_PROJECT_VERSIONS = 25)
    for (let i = 0; i < 26; i += 1) {
      await alice.post("/api/projects/versioned-studio/versions").send({ label: `Cap ${i}` });
    }
    const cappedRes = await alice.get("/api/projects/versioned-studio/versions");
    expect(cappedRes.status).toBe(200);
    expect(cappedRes.body.versions.length).toBeLessThanOrEqual(25);
  });

  it("returns 503 DATABASE_UNAVAILABLE cleanly when MongoDB is disconnected", async () => {
    await disconnectDatabase();
    const res = await request(app).get("/api/projects");
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("DATABASE_UNAVAILABLE");

    await connectDatabase(mongoServer.getUri());
  });
});
