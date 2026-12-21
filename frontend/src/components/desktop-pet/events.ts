type Pose = string;

export const petSignal = 'dcpet:community';
export type PetEvent = { message:string; pose:Pose; outcome?:'win'|'loss'|'draw'; eventId?:string; game?:'cards'|'rps'|'bugs' };
export function cheer(message:string, pose:Pose, game?:PetEvent['game'], outcome?:PetEvent['outcome'], eventId?:string) {
  window.dispatchEvent(new CustomEvent<PetEvent>(petSignal,{ detail:{message,pose,game,outcome,eventId} }));
}
