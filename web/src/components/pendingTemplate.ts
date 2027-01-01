/** A flow chosen on the Templates page, waiting for the project's plan to be shown. */
let chosen: string | null = null;

export const chooseTemplate = (id: string) => { chosen = id; };
export const chosenTemplate = () => chosen;
export const forgetTemplate = () => { chosen = null; };
