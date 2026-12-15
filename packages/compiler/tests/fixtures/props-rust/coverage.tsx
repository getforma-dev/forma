// pagePropsRust coverage page: every generated shape, Rust keywords and renames.
import type { Seat } from './seat';

interface Owner {
  displayName: string;
  id: number;
}

type Props = {
  title: string;
  enabled: boolean;
  ratio: number;
  seats: Seat[];
  owner: Owner;
  backup: Owner | null;
  tags?: string[];
  scores: (number | null)[];
  type: string;
  self: boolean;
  async: number;
  'tenant-name': string;
  isOK: boolean;
  latency_ms: number;
  _private: string;
};

export function Coverage(props: Props) {
  return <p>{props.title}</p>;
}
