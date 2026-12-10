export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "PromptSpace 3D API",
    version: "0.1.0",
    description:
      "REST API for PromptSpace 3D authentication, user accounts, and MongoDB project/scene persistence."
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
          "200": { description: "API server is running" }
        }
      }
    },
    "/api/auth/register": {
      post: {
        summary: "Register a new user account and issue HttpOnly session cookie",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name", "email", "password"],
                properties: {
                  name: { type: "string", example: "Alice Creator" },
                  email: { type: "string", format: "email" },
                  password: { type: "string", minLength: 8 }
                }
              }
            }
          }
        },
        responses: {
          "201": { description: "User registered and signed in" },
          "400": { description: "Validation error" },
          "409": { description: "Email already registered" }
        }
      }
    },
    "/api/auth/login": {
      post: {
        summary: "Sign in with email and password",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["email", "password"],
                properties: {
                  email: { type: "string", format: "email" },
                  password: { type: "string" }
                }
              }
            }
          }
        },
        responses: {
          "200": { description: "Signed in; sets HttpOnly session cookie" },
          "401": { description: "Invalid email or password" }
        }
      }
    },
    "/api/auth/logout": {
      post: {
        summary: "Clear session cookie and sign out",
        responses: {
          "200": { description: "Signed out" }
        }
      }
    },
    "/api/auth/me": {
      get: {
        summary: "Get the currently signed-in user's profile",
        responses: {
          "200": { description: "Authenticated user profile" },
          "401": { description: "Not signed in or invalid token" }
        }
      },
      patch: {
        summary: "Update the signed-in user's display name",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name"],
                properties: {
                  name: { type: "string" }
                }
              }
            }
          }
        },
        responses: {
          "200": { description: "Updated user profile" },
          "401": { description: "Not signed in" }
        }
      }
    },
    "/api/projects": {
      get: {
        summary: "List projects owned by the authenticated user",
        responses: {
          "200": { description: "Array of owned project summaries" },
          "401": { description: "Authentication required" },
          "503": { description: "MongoDB unavailable" }
        }
      },
      post: {
        summary: "Create a new project owned by the authenticated user",
        responses: {
          "201": { description: "Project created" },
          "400": { description: "Validation or binary-asset policy error" },
          "401": { description: "Authentication required" },
          "409": { description: "Project ID already exists" }
        }
      }
    },
    "/api/projects/{projectId}": {
      get: {
        summary: "Get a project and its scene graph by ID",
        parameters: [{ $ref: "#/components/parameters/ProjectIdParam" }],
        responses: {
          "200": { description: "Project details and scene graph" },
          "401": { description: "Authentication required" },
          "403": { description: "Forbidden — project belongs to another user" },
          "404": { description: "Project not found" }
        }
      },
      put: {
        summary: "Update project metadata and/or scene graph",
        parameters: [{ $ref: "#/components/parameters/ProjectIdParam" }],
        responses: {
          "200": { description: "Project updated" },
          "400": { description: "Validation or scene integrity error" },
          "401": { description: "Authentication required" },
          "403": { description: "Forbidden — project belongs to another user" },
          "404": { description: "Project not found" }
        }
      },
      delete: {
        summary: "Delete a project owned by the authenticated user",
        parameters: [{ $ref: "#/components/parameters/ProjectIdParam" }],
        responses: {
          "200": { description: "Project deleted" },
          "401": { description: "Authentication required" },
          "403": { description: "Forbidden — project belongs to another user" },
          "404": { description: "Project not found" }
        }
      }
    },
    "/api/projects/{projectId}/versions": {
      get: {
        summary: "List persisted version metadata snapshots for an owned project",
        parameters: [{ $ref: "#/components/parameters/ProjectIdParam" }],
        responses: {
          "200": { description: "List of ProjectVersionSummaryDto" },
          "401": { description: "Authentication required" },
          "403": { description: "Forbidden" }
        }
      },
      post: {
        summary: "Create a named or automatic scene version snapshot",
        parameters: [{ $ref: "#/components/parameters/ProjectIdParam" }],
        responses: {
          "201": { description: "Created ProjectVersionSummaryDto" },
          "400": { description: "Invalid version label or scene integrity error" },
          "401": { description: "Authentication required" }
        }
      }
    },
    "/api/projects/{projectId}/versions/{versionId}/restore": {
      post: {
        summary:
          "Restore a previous version non-destructively (creates an auto-backup of current scene first)",
        parameters: [{ $ref: "#/components/parameters/ProjectIdParam" }],
        responses: {
          "200": { description: "Restored ProjectDetailDto and backupVersion summary" },
          "401": { description: "Authentication required" },
          "404": { description: "Project or version not found" }
        }
      }
    },
    "/api/ai/status": {
      get: {
        summary:
          "Get active AI planner provider, fallback mode, and allowed scene-plan capabilities",
        responses: {
          "200": { description: "AI provider capability summary" }
        }
      }
    },
    "/api/ai/plan": {
      post: {
        summary:
          "Convert a natural-language prompt into a schema-validated structured 3D scene plan preview",
        responses: {
          "200": { description: "Validated ScenePlanResponseDto (ready or needs_clarification)" },
          "400": { description: "Invalid prompt request" },
          "422": { description: "Untrusted AI output rejected by schema, lock, or safety checks" }
        }
      }
    },
    "/api/jobs/health": {
      get: {
        summary:
          "Inspect active generation job queue backend (bullmq/memory) and retry/timeout policy",
        responses: {
          "200": { description: "Queue health and policy summary" }
        }
      }
    },
    "/api/jobs": {
      get: {
        summary:
          "List persisted generation jobs owned by the caller (optionally filtered by sceneId)",
        responses: {
          "200": { description: "List of GenerationJobDto items" }
        }
      },
      post: {
        summary:
          "Submit an asynchronous AI generation job with deduplication, retries, and timeout",
        responses: {
          "200": {
            description: "Attached to an existing active duplicate job (deduplicated: true)"
          },
          "202": { description: "New generation job queued (deduplicated: false)" }
        }
      }
    },
    "/api/jobs/{jobId}": {
      get: {
        summary: "Fetch current status, metadata, result, or sanitized failure summary for a job",
        responses: {
          "200": { description: "GenerationJobDto" },
          "403": { description: "Forbidden — job owned by another user" },
          "404": { description: "Job not found" }
        }
      }
    },
    "/api/jobs/{jobId}/cancel": {
      post: {
        summary: "Cancel a queued or in-flight generation job owned by the caller",
        responses: {
          "200": { description: "Cancelled GenerationJobDto" },
          "403": { description: "Forbidden — job owned by another user" },
          "404": { description: "Job not found" }
        }
      }
    },
    "/api/3d/status": {
      get: {
        summary: "Get Step 13 free 3D generation provider and object storage capabilities",
        responses: {
          "200": { description: "Provider, mode, Hugging Face Space, and storage backend summary" }
        }
      }
    },
    "/api/3d/assets": {
      get: {
        summary: "List generated normalized GLB asset metadata owned by the caller",
        responses: {
          "200": { description: "Array of Generated3dAssetDto metadata entries" }
        }
      }
    },
    "/api/3d/assets/{fileName}": {
      get: {
        summary: "Stream a generated normalized .glb binary from object storage",
        responses: {
          "200": { description: "Binary model/gltf-binary (.glb) payload" },
          "404": { description: "Asset metadata or stored object not found" }
        }
      }
    }
  },
  components: {
    parameters: {
      ProjectIdParam: {
        name: "projectId",
        in: "path",
        required: true,
        schema: { type: "string", example: "sample-dev-studio" }
      }
    }
  }
} as const;
