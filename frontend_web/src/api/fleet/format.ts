// Copyright 2026 DataRobot, Inc.
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//   http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

// Time of day from a data timestamp. The date never changes inside the replayed hour.
export function clock(timestamp: string, seconds = false): string {
  return timestamp.slice(11, seconds ? 19 : 16);
}

export function number(value: number, digits = 0): string {
  return value.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function signed(value: number, digits = 0): string {
  const size = number(Math.abs(value), digits);
  if (Number(value.toFixed(digits)) === 0) {
    return size;
  }
  return `${value > 0 ? '+' : '\u2212'}${size}`;
}
