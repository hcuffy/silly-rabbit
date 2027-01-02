export interface AriaNode {
  role: string;
  name?: string;
  value?: string;
  selected: boolean;
  children: AriaNode[];
}
