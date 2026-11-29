import slugify from 'slugify';

/** Converts string to a slug form. "/" becomes a word break so titles never build nested URLs. */
export const slugifyString = str => {
  return slugify(String(str).replace(/\//g, ' '), {
    replacement: '-',
    remove: /[#,&,+()$~%.'":*¿?¡!<>{}]/g,
    lower: true
  });
};
