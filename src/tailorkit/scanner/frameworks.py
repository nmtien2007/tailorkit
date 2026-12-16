"""Data tables: dependency name -> framework / test framework / e2e."""
from __future__ import annotations

FRAMEWORK_DEPS: dict[str, str] = {
    # JS/TS
    "@nestjs/core": "nestjs", "express": "express", "fastify": "fastify", "koa": "koa", "hono": "hono",
    "next": "nextjs", "nuxt": "nuxt", "react": "react", "vue": "vue", "@angular/core": "angular",
    "svelte": "svelte", "@sveltejs/kit": "sveltekit", "remix": "remix", "@remix-run/node": "remix",
    "typeorm": "typeorm", "prisma": "prisma", "@prisma/client": "prisma", "sequelize": "sequelize",
    "mongoose": "mongoose", "drizzle-orm": "drizzle", "vite": "vite", "electron": "electron",
    # Python
    "fastapi": "fastapi", "django": "django", "flask": "flask", "sqlalchemy": "sqlalchemy",
    "alembic": "alembic", "pydantic": "pydantic", "celery": "celery", "starlette": "starlette",
    # Java/Kotlin
    "spring-boot": "spring-boot", "spring-boot-starter-web": "spring-boot", "spring-boot-starter": "spring-boot",
    "org.springframework.boot": "spring-boot", "spring-boot-starter-data-jpa": "spring-data-jpa",
    "quarkus": "quarkus", "micronaut": "micronaut", "hibernate-core": "hibernate",
    # .NET
    "microsoft.aspnetcore.app": "aspnet-core", "microsoft.net.sdk.web": "aspnet-core",
    "microsoft.entityframeworkcore": "entity-framework", "mediatr": "mediatr", "automapper": "automapper",
    "microsoft.aspnetcore.components": "blazor",
    # Go
    "github.com/gin-gonic/gin": "gin", "github.com/labstack/echo": "echo", "github.com/gofiber/fiber": "fiber",
    "gorm.io/gorm": "gorm", "github.com/go-chi/chi": "chi",
    # Rust
    "actix-web": "actix-web", "axum": "axum", "rocket": "rocket", "tokio": "tokio", "diesel": "diesel",
    # PHP / Ruby
    "laravel/framework": "laravel", "symfony/framework-bundle": "symfony", "rails": "rails", "sinatra": "sinatra",
}

TEST_DEPS: dict[str, str] = {
    "jest": "jest", "vitest": "vitest", "mocha": "mocha", "ava": "ava", "jasmine": "jasmine",
    "pytest": "pytest", "nose2": "nose2", "junit": "junit", "junit-jupiter": "junit", "org.junit.jupiter": "junit",
    "testng": "testng", "xunit": "xunit", "nunit": "nunit", "mstest.testframework": "mstest",
    "phpunit/phpunit": "phpunit", "rspec": "rspec", "minitest": "minitest",
}
E2E_DEPS: dict[str, str] = {
    "@playwright/test": "playwright", "playwright": "playwright", "cypress": "cypress",
    "selenium-webdriver": "selenium", "selenium": "selenium", "puppeteer": "puppeteer",
    "protractor": "protractor", "webdriverio": "webdriverio", "robotframework": "robotframework",
}
