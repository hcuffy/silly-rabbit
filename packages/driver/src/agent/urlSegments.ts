const BOUNDARY = /[/?#&=:]/;

function isBoundary(character: string | undefined): boolean {
  return character === undefined || BOUNDARY.test(character);
}

export function urlContainsSegments(url: string, fragment: string): boolean {
  for (let start = url.indexOf(fragment); start !== -1; start = url.indexOf(fragment, start + 1)) {
    const startsClean = isBoundary(fragment[0]) || isBoundary(url[start - 1]);
    const endsClean = isBoundary(fragment.at(-1)) || isBoundary(url[start + fragment.length]);
    if (startsClean && endsClean) {
      return true;
    }
  }
  return false;
}
