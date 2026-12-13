import { fireEvent } from "@testing-library/react-native";

// Model a user fling; momentum completion without a gesture is intentionally
// ignored by PickerWheel's programmatic-scroll protection.
export function scrollPickerWheel(wheel: Parameters<typeof fireEvent>[0], itemIndex: number) {
    const event = { nativeEvent: { contentOffset: { y: itemIndex * 30 }, velocity: { y: 1 } } };
    fireEvent(wheel, "scrollBeginDrag");
    fireEvent(wheel, "scrollEndDrag", event);
    fireEvent(wheel, "momentumScrollBegin");
    fireEvent(wheel, "momentumScrollEnd", event);
}
