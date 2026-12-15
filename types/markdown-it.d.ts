// The terminal renderer consumes only the parser's token interface.
declare module "markdown-it" {
  export interface Token {
    type: string;
    content: string;
    tag: string;
    level: number;
    info: string;
    children: Token[] | null;
    attrGet(name: string): string | null;
  }
  export default class MarkdownIt {
    validateLink(url: string): boolean;
    parse(text: string, env: object): Token[];
  }
}
