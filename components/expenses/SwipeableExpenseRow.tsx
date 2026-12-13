import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import React, { useLayoutEffect } from "react";
import { StyleSheet, TouchableOpacity, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
    runOnJS,
    useAnimatedStyle,
    useSharedValue,
    withTiming,
} from "react-native-reanimated";

import CustomText from "@/components/CustomText";
import ExpenseRow from "@/components/expenses/ExpenseRow";
import { Colors } from "@/constants/colors";

const ACTION_WIDTH = 76;
const REVEAL = ACTION_WIDTH + 8;
const SNAP = { duration: 180 };

type RowProps = React.ComponentProps<typeof ExpenseRow>;

export default function SwipeableExpenseRow({
    isOpen,
    setOpenExpenseId,
    onDelete,
    onPress,
    ...row
}: RowProps & {
    isOpen: boolean;
    setOpenExpenseId: React.Dispatch<React.SetStateAction<string | null>>;
    onDelete: RowProps["onPress"];
}) {
    const { id } = row.expense;
    const offset = useSharedValue(0);
    const start = useSharedValue(0);
    const swiped = useSharedValue(false);

    useLayoutEffect(() => {
        offset.value = withTiming(isOpen ? -REVEAL : 0, SNAP);
    }, [isOpen, offset]);

    useLayoutEffect(() => {
        // A virtualized row can unmount without the expense list changing.
        return () => setOpenExpenseId((current) => current === id ? null : current);
    }, [id, setOpenExpenseId]);

    const pan = Gesture.Pan()
        .withTestId(`expense-swipe-${id}`)
        .activeOffsetX([-12, 12])
        .failOffsetY([-8, 8])
        .onBegin(() => {
            // Ignore any press delivered on release until a new touch starts.
            swiped.value = false;
        })
        .onStart(() => {
            swiped.value = true;
            start.value = offset.value;
        })
        .onUpdate(({ translationX }) => {
            offset.value = Math.max(-REVEAL, Math.min(0, start.value + translationX));
        })
        .onEnd(({ translationX, velocityX }, success) => {
            const projected = start.value + translationX + velocityX * 0.05;
            const open = success ? projected < -REVEAL / 2 : isOpen;
            if (open === isOpen) {
                offset.value = withTiming(open ? -REVEAL : 0, SNAP);
            } else {
                runOnJS(setOpenExpenseId)(open ? id : null);
            }
        });

    const cardStyle = useAnimatedStyle(() => ({
        transform: [{ translateX: offset.value }],
    }));
    const actionStyle = useAnimatedStyle(() => ({
        transform: [{ translateX: REVEAL + offset.value }],
    }));

    return (
        <GestureDetector gesture={pan}>
            <View style={styles.container}>
                <View
                    style={styles.action}
                    pointerEvents={isOpen ? "auto" : "none"}
                    accessibilityElementsHidden={!isOpen}
                    importantForAccessibility={isOpen ? "yes" : "no-hide-descendants"}
                >
                    <Animated.View style={[styles.slide, actionStyle]}>
                        <TouchableOpacity
                            style={styles.button}
                            accessibilityRole="button"
                            accessibilityLabel={`Delete ${row.expense.title}`}
                            onPress={() => {
                                if (isOpen && !swiped.value) onDelete(row.expense);
                            }}
                        >
                            <MaterialCommunityIcons name="trash-can-outline" size={22} color={Colors.white} />
                            <CustomText weight="semibold" style={styles.label}>Delete</CustomText>
                        </TouchableOpacity>
                    </Animated.View>
                </View>
                <Animated.View style={cardStyle}>
                    <ExpenseRow
                        {...row}
                        onPress={(expense) => {
                            if (!swiped.value) onPress(expense);
                        }}
                    />
                </Animated.View>
            </View>
        </GestureDetector>
    );
}

const styles = StyleSheet.create({
    container: { marginBottom: 12 },
    slide: { flex: 1 },
    action: {
        position: "absolute",
        width: ACTION_WIDTH,
        top: 0,
        bottom: 0,
        right: 0,
        overflow: "hidden",
        borderRadius: 15,
    },
    button: {
        flex: 1,
        borderRadius: 15,
        alignItems: "center",
        justifyContent: "center",
        gap: 4,
        backgroundColor: Colors.red,
    },
    label: { color: Colors.white, fontSize: 12 },
});
