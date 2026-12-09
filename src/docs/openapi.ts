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
