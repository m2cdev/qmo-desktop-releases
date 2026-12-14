// OS-level mouse input for bubble-check on macOS (CGEvent at the HID tap): click X Y, rclick X Y, drag X1 Y1 X2 Y2.
// Coordinates are screen points (Electron DIPs). Run from the workflow shell, which has the PostEvent grant.
import Foundation
import CoreGraphics
let a = CommandLine.arguments
let src = CGEventSource(stateID: .hidSystemState)
func p(_ i: Int) -> CGPoint { CGPoint(x: Double(a[i])!, y: Double(a[i + 1])!) }
func post(_ t: CGEventType, _ at: CGPoint, _ b: CGMouseButton = .left) { CGEvent(mouseEventSource: src, mouseType: t, mouseCursorPosition: at, mouseButton: b)?.post(tap: .cghidEventTap) }
switch a[1] {
case "click":
  post(.mouseMoved, p(2)); usleep(250_000); post(.leftMouseDown, p(2)); usleep(90_000); post(.leftMouseUp, p(2))
case "rclick":
  post(.mouseMoved, p(2)); usleep(250_000); post(.rightMouseDown, p(2), .right); usleep(90_000); post(.rightMouseUp, p(2), .right)
case "drag":
  let s = p(2), e = p(4)
  post(.mouseMoved, s); usleep(250_000); post(.leftMouseDown, s); usleep(120_000)
  for i in 1...40 { let f = Double(i) / 40; post(.leftMouseDragged, CGPoint(x: s.x + (e.x - s.x) * f, y: s.y + (e.y - s.y) * f)); usleep(14_000) }
  usleep(120_000); post(.leftMouseUp, e)
default: print("unknown \(a[1])")
}
