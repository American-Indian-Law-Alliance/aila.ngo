import chunk from "lodash.chunk";
import {slugifyString} from './filters/slugify.js';

const sortNewestFirst = items => {
  return [...items].sort((a, b) => b.date - a.date);
};

/** All blog posts as a collection. */
export const getAllPosts = collection => {
  return collection.getFilteredByGlob('./src/posts/**/*.md').reverse();
};

/** All relevant pages as a collection for sitemap.xml */
export const showInSitemap = collection => {
  return collection.getFilteredByGlob('./src/**/*.{md,njk}');
};

/** All tags from all posts as a collection - excluding custom collections */
export const tagList = collection => {
  const tagsMap = new Map();
  collection.getAll().forEach(item => {
    if (!item.data.tags) return;
    item.data.tags.filter(tag => !['posts', 'all'].includes(tag)).forEach(tag => tagsMap.set(slugifyString(tag), tag));
  });
  return Array.from(tagsMap.values()).sort();
};

export const tagPages = collection => {
  let paginationSize = 15;
  // Thanks @zachleat - https://github.com/11ty/eleventy/issues/332#issuecomment-445236776
  let tagMap = [];
  let tagsArray = tagList(collection);
  for (let tagName of tagsArray) {
    let tagItems = sortNewestFirst(collection.getAll().filter(item =>
      item.data.tags?.some(tag => slugifyString(tag) === slugifyString(tagName))
    ));
    let pagedItems = chunk(tagItems, paginationSize);
    for (let pageNumber = 0, max = pagedItems.length; pageNumber < max; pageNumber++) {
      tagMap.push({
        name: tagName,
        slug: slugifyString(tagName),
        type: "tag",
        totalPages: (max - 1),
        pageNumber: pageNumber,
        pageData: pagedItems[pageNumber]
      });
    }
  }
  return tagMap;
};

/** All Categories from all posts as a collection */

export const categoriesList = collection => {
  const categories = Object.entries(collection.getFilteredByGlob('./src/posts/**/*.md')[0].data.pagesCMS.categories).map(category => {
    return {
      title: category[1].title,
      slug: category[1].slug
    }
  });

  return categories;
};

export const categoriesPages = collection => {
  let paginationSize = 15;
  const categoriesPages = collection.getFilteredByGlob('./src/posts/**/*.md').filter((item) => item.data.categories)

  // Thanks @zachleat - https://github.com/11ty/eleventy/issues/332#issuecomment-445236776
  let categoryMap = [];
  let categoriesArray = categoriesList(collection);
  for (let category of categoriesArray) {
    let categoryItems = sortNewestFirst(categoriesPages.filter((item) => item.data.categories.includes(category.slug)));
    let pagedItems = chunk(categoryItems, paginationSize);
    for (let pageNumber = 0, max = pagedItems.length; pageNumber < max; pageNumber++) {
      categoryMap.push({
        name: category.title,
        slug: category.slug,
        type: "category",
        totalPages: (max - 1),
        pageNumber: pageNumber,
        pageData: pagedItems[pageNumber]
      });
    }
  }
  return categoryMap;
};
