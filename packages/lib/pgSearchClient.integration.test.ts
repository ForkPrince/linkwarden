import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@linkwarden/prisma";
import { searchLinksWithPg } from "./pgSearchClient";

// Runs against a real database (DATABASE_URL): what matters is how PostgreSQL
// tokenizes and matches the stored search vectors.

const suffix = `${Date.now()}_${Math.random().toString(16).slice(2, 7)}`;

let userId: number;
let urlLinkId: number;
let textLinkId: number;
let tagLinkId: number;
let unrelatedLinkId: number;
let atticLinkId: number;

const search = (generalQuery: string) =>
  searchLinksWithPg({
    generalQuery,
    tokens: [],
    userId,
    sortField: "id",
    sortDirection: "desc",
  });

beforeAll(async () => {
  const user = await prisma.user.create({
    data: {
      username: `pgsearch_${suffix}`,
      email: `pgsearch_${suffix}@x.test`,
    },
  });
  userId = user.id;

  const collection = await prisma.collection.create({
    data: { name: "shelf", ownerId: userId },
  });
  const attic = await prisma.collection.create({
    data: { name: "attic", ownerId: userId },
  });

  const makeLink = async (data: {
    name?: string;
    url?: string;
    textContent?: string;
    collectionId?: number;
  }) =>
    (
      await prisma.link.create({
        data: {
          collectionOrder: 0,
          collectionId: collection.id,
          ...data,
        },
      })
    ).id;

  urlLinkId = await makeLink({ url: "https://lost.lemon4ik.kz/" });
  textLinkId = await makeLink({ textContent: "A ship was lost at sea" });
  tagLinkId = await makeLink({ name: "tagged link" });
  unrelatedLinkId = await makeLink({ name: "unrelated" });
  atticLinkId = await makeLink({
    name: "in the attic",
    collectionId: attic.id,
  });

  await prisma.tag.create({
    data: {
      name: "lost-and-found",
      ownerId: userId,
      links: { connect: { id: tagLinkId } },
    },
  });
});

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: userId } });
  await prisma.$disconnect();
});

describe("searchLinksWithPg", () => {
  it("matches URL segments by prefix", async () => {
    expect((await search("lost")).ids).toContain(urlLinkId);
    expect((await search("lemon")).ids).toContain(urlLinkId);
  });

  it("keeps matching the URL as a whole", async () => {
    expect((await search("lost.lemon4ik.kz")).ids).toContain(urlLinkId);
  });

  it("matches partial and stemmed words in the archived text", async () => {
    expect((await search("shi")).ids).toContain(textLinkId);
    expect((await search("ships")).ids).toContain(textLinkId);
  });

  it("matches tag names", async () => {
    expect((await search("lost")).ids).toContain(tagLinkId);
  });

  it("matches collection names", async () => {
    expect((await search("attic")).ids).toContain(atticLinkId);
  });

  it("excludes links that do not match", async () => {
    expect((await search("lost")).ids).not.toContain(unrelatedLinkId);
  });

  it("combines the general text with field filters", async () => {
    const result = await searchLinksWithPg({
      generalQuery: "lost",
      tokens: [{ field: "tag", value: "lost-and-found", isNegative: false }],
      userId,
      sortField: "id",
      sortDirection: "desc",
    });

    expect(result.ids).toEqual([tagLinkId]);
  });
});
