# Architecture Decisions

## 1. Monorepo Structure
- **Decision**: Use a monorepo setup (using `bun workspaces` or similar).
- **Reasoning**: Allows sharing types, database schemas, and validation logic between the Next.js frontend and Hono backend, ensuring end-to-end type safety.

## 2. Frontend Framework
- **Decision**: Next.js with App Router, TypeScript, Tailwind CSS.
- **Reasoning**: Modern, supports React Server Components, and provides a robust foundation for building institutional dashboards.

## 3. Backend Framework
- **Decision**: Hono (TypeScript).
- **Reasoning**: Lightweight, fast, Edge-compatible, with excellent TypeScript support. Provides a clean REST API layer separate from Next.js server actions.

## 4. Database & ORM
- **Decision**: PostgreSQL with Drizzle ORM.
- **Reasoning**: Relational data model is strictly required for this institutional platform. Drizzle provides excellent type safety and migration management.

## 5. Authentication & Authorization
- **Decision**: Backend-enforced RBAC (Role-Based Access Control). Token or Session-based authentication.
- **Reasoning**: Security requirement. The backend API must verify roles before serving any data or accepting mutations. Frontend route hiding is not sufficient.

## 6. File Storage
- **Decision**: Object storage abstraction (S3-compatible). For local MVP, use local file system storage.
- **Reasoning**: Keeps the database lean. Allows easy migration to production storage solutions (AWS S3, MinIO) later.

## 7. AI Strategy
- **Decision**: Complete isolation of AI from the MVP core functionality.
- **Reasoning**: The platform must function fully without AI. AI will be added later as an optional layer consuming authorized structured data.
