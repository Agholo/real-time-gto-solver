// Protocol views: extra views beside Frames, each built from the messages of one
// protocol. The panel offers a view once it has something to show.
//
// To add one, write a module that exports an object of this shape and list it below:
//
//   {
//     id: 'my-protocol',            // used in element ids
//     label: 'My protocol',         // the text of its button in the view switch
//     create(pane, { onAvailable }) // `pane` is the view's own scrolling element; call
//                                   // `onAvailable` when content turns up outside `apply`
//       => ({
//         apply(message, frame),    // every frame's JSON content; return true when the view changed
//         hasContent(),             // whether the view is worth offering yet
//         render(),                 // draw into `pane`; called only while the view is showing
//         clear(),                  // the log was cleared
//       }),
//   }
//
// `message` is the parsed JSON of a frame (for Socket.IO, the array after the packet
// prefix) and `frame` is `{ direction, at, size, connectionKey, ... }`. A view that does
// not know a message returns false and leaves it alone.

import { messageTypes } from './message-types.js';
import { poker } from './poker.js';

export const PROTOCOLS = [poker, messageTypes];
