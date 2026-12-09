import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { createApp } from "../../app.js";
import { connectDatabase, disconnectDatabase } from "../../config/database.js";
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

describe("Projects API & MongoDB persistence", () => {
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
    await ProjectModel.deleteMany({});
  });

  it("reports healthy status and serves OpenAPI docs JSON", async () => {
    const healthRes = await request(app).get("/api/health");
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.database).toBe("connected");

    const docsRes = await request(app).get("/api/docs.json");
    expect(docsRes.status).toBe(200);
    expect(docsRes.body.openapi).toBe("3.0.3");
    expect(docsRes.body.paths["/api/projects"]).toBeDefined();
  });

  it("performs create, list, get, update, and delete CRUD for the owning user", async () => {
    const createRes = await request(app)
      .post("/api/projects")
      .set("x-owner-id", "owner-alice")
      .send({
        projectId: "alice-studio",
        name: "Alice Studio",
        category: "Interior",
        description: "Test studio",
        scene: VALID_SCENE
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.project.projectId).toBe("alice-studio");
    expect(createRes.body.project.objectCount).toBe(2);

    const listRes = await request(app).get("/api/projects").set("x-owner-id", "owner-alice");
    expect(listRes.status).toBe(200);
    expect(listRes.body.projects).toHaveLength(1);
    expect(listRes.body.projects[0].name).toBe("Alice Studio");

    const getRes = await request(app)
      .get("/api/projects/alice-studio")
      .set("x-owner-id", "owner-alice");
    expect(getRes.status).toBe(200);
    expect(getRes.body.project.scene.nodes).toHaveLength(2);

    const updateRes = await request(app)
      .put("/api/projects/alice-studio")
      .set("x-owner-id", "owner-alice")
      .send({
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

    const delRes = await request(app)
      .delete("/api/projects/alice-studio")
      .set("x-owner-id", "owner-alice");
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);

    const afterDelRes = await request(app)
      .get("/api/projects/alice-studio")
      .set("x-owner-id", "owner-alice");
    expect(afterDelRes.status).toBe(404);
  });

  it("enforces project ownership across list, get, update, and delete", async () => {
    await request(app)
      .post("/api/projects")
      .set("x-owner-id", "owner-alice")
      .send({ projectId: "private-scene", name: "Private Scene", scene: VALID_SCENE });

    const bobList = await request(app).get("/api/projects").set("x-owner-id", "owner-bob");
    expect(bobList.status).toBe(200);
    expect(bobList.body.projects).toHaveLength(0);

    const bobGet = await request(app)
      .get("/api/projects/private-scene")
      .set("x-owner-id", "owner-bob");
    expect(bobGet.status).toBe(403);
    expect(bobGet.body.error.code).toBe("FORBIDDEN");

    const bobPut = await request(app)
      .put("/api/projects/private-scene")
      .set("x-owner-id", "owner-bob")
      .send({ name: "Hijacked" });
    expect(bobPut.status).toBe(403);

    const bobDelete = await request(app)
      .delete("/api/projects/private-scene")
      .set("x-owner-id", "owner-bob");
    expect(bobDelete.status).toBe(403);
  });

  it("rejects invalid transforms, hierarchy cycles, duplicate project IDs, and embedded binary blobs", async () => {
    // Invalid scale = 0
    const badScale = await request(app)
      .post("/api/projects")
      .send({
        name: "Bad Scale",
        scene: {
          ...VALID_SCENE,
          nodes: [{ ...VALID_SCENE.nodes[0]! }, { ...VALID_SCENE.nodes[1]!, scale: [0, 1, 1] }]
        }
      });
    expect(badScale.status).toBe(400);
    expect(badScale.body.error.code).toBe("VALIDATION_ERROR");

    // Hierarchy cycle
    const cycleRes = await request(app)
      .post("/api/projects")
      .send({
        name: "Cycle Scene",
        scene: {
          ...VALID_SCENE,
          nodes: [{ ...VALID_SCENE.nodes[0]!, parentId: "group-1" }]
        }
      });
    expect(cycleRes.status).toBe(400);
    expect(cycleRes.body.error.code).toBe("INVALID_HIERARCHY");

    // Embedded binary data URI
    const binaryRes = await request(app).post("/api/projects").send({
      name: "Binary Blob Scene",
      description: "data:model/gltf-binary;base64,AAAA"
    });
    expect(binaryRes.status).toBe(400);
    expect(binaryRes.body.error.code).toBe("BINARY_ASSET_NOT_ALLOWED");

    // Duplicate projectId conflict
    await request(app).post("/api/projects").send({ projectId: "dup-id", name: "First" });
    const dupRes = await request(app)
      .post("/api/projects")
      .send({ projectId: "dup-id", name: "Second" });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe("PROJECT_ALREADY_EXISTS");
  });

  it("returns 503 DATABASE_UNAVAILABLE cleanly when MongoDB is disconnected", async () => {
    await disconnectDatabase();
    const res = await request(app).get("/api/projects");
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("DATABASE_UNAVAILABLE");

    // Reconnect for cleanliness
    await connectDatabase(mongoServer.getUri());
  });
});
