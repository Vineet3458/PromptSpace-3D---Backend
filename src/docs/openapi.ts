export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "PromptSpace 3D API",
    version: "0.1.0",
    description:
      "REST API for PromptSpace 3D project and scene persistence. Large binary assets are excluded from MongoDB documents."
  },
  servers: [
    {
      url: "http://localhost:4000",
      description: "Local development server"
    }
  ],
  paths: {
    "/api/health": {
      get: {
        summary: "Service and database health status",
        responses: {
          "200": {
            description: "API server is running",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "string", example: "ok" },
                    service: { type: "string", example: "promptspace-3d-api" },
                    version: { type: "string", example: "0.1.0" },
                    database: { type: "string", enum: ["connected", "disconnected"] },
                    timestamp: { type: "string", format: "date-time" }
                  }
                }
              }
            }
          }
        }
      }
    },
    "/api/projects": {
      get: {
        summary: "List projects owned by the active user",
        parameters: [{ $ref: "#/components/parameters/OwnerHeader" }],
        responses: {
          "200": { description: "Array of owned project summaries" },
          "503": { description: "MongoDB unavailable" }
        }
      },
      post: {
        summary: "Create a new project and initial scene",
        parameters: [{ $ref: "#/components/parameters/OwnerHeader" }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/CreateProjectRequest" }
            }
          }
        },
        responses: {
          "201": { description: "Project created" },
          "400": { description: "Validation or binary-asset policy error" },
          "409": { description: "Project ID already exists" },
          "503": { description: "MongoDB unavailable" }
        }
      }
    },
    "/api/projects/{projectId}": {
      get: {
        summary: "Get a project and its scene graph by ID",
        parameters: [
          { $ref: "#/components/parameters/OwnerHeader" },
          { $ref: "#/components/parameters/ProjectIdParam" }
        ],
        responses: {
          "200": { description: "Project details and scene graph" },
          "403": { description: "Forbidden — project belongs to another owner" },
          "404": { description: "Project not found" }
        }
      },
      put: {
        summary: "Update project metadata and/or scene graph",
        parameters: [
          { $ref: "#/components/parameters/OwnerHeader" },
          { $ref: "#/components/parameters/ProjectIdParam" }
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/UpdateProjectRequest" }
            }
          }
        },
        responses: {
          "200": { description: "Project updated" },
          "400": { description: "Validation or scene integrity error" },
          "403": { description: "Forbidden — project belongs to another owner" },
          "404": { description: "Project not found" }
        }
      },
      delete: {
        summary: "Delete a project owned by the active user",
        parameters: [
          { $ref: "#/components/parameters/OwnerHeader" },
          { $ref: "#/components/parameters/ProjectIdParam" }
        ],
        responses: {
          "200": { description: "Project deleted" },
          "403": { description: "Forbidden — project belongs to another owner" },
          "404": { description: "Project not found" }
        }
      }
    }
  },
  components: {
    parameters: {
      OwnerHeader: {
        name: "x-owner-id",
        in: "header",
        required: false,
        description: "Step 6 development owner identifier (replaced by JWT auth in Step 7).",
        schema: { type: "string", example: "local-dev-owner" }
      },
      ProjectIdParam: {
        name: "projectId",
        in: "path",
        required: true,
        schema: { type: "string", example: "sample-dev-studio" }
      }
    },
    schemas: {
      CreateProjectRequest: {
        type: "object",
        required: ["name"],
        properties: {
          projectId: { type: "string" },
          name: { type: "string", example: "Cyberpunk Developer Studio" },
          category: {
            type: "string",
            enum: ["Interior", "Architecture", "Product", "Environment"]
          },
          description: { type: "string" },
          scene: { $ref: "#/components/schemas/ScenePayload" }
        }
      },
      UpdateProjectRequest: {
        type: "object",
        properties: {
          name: { type: "string" },
          category: {
            type: "string",
            enum: ["Interior", "Architecture", "Product", "Environment"]
          },
          description: { type: "string" },
          scene: { $ref: "#/components/schemas/ScenePayload" }
        }
      },
      ScenePayload: {
        type: "object",
        properties: {
          schemaVersion: { type: "integer", enum: [1] },
          starterMode: { type: "string", enum: ["blank", "sample-room"] },
          selectedId: { type: "string", nullable: true },
          nodes: { type: "array", items: { type: "object" } }
        }
      }
    }
  }
} as const;
