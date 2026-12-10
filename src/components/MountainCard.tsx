import React from "react";
import { allRoutes, getPicture } from "../utils/mountain";
import Card from "./Card";
import { Mountain } from "../layers/mountains";
import { useRouteUpdater } from "../routing/router";
import { locationPage } from "../routing/routes";

export default function MountainCard(props: { mountain: Mountain }) {
    const routes = allRoutes(props.mountain)
    const picture = getPicture(props.mountain)
    const updateRoute = useRouteUpdater()

    const label = `${props.mountain.name} (${props.mountain.altitude})`
    const page = props.mountain.latlng && locationPage(props.mountain.latlng[0], props.mountain.latlng[1], label)

    const handleClick = (e: React.MouseEvent) => {
        e.preventDefault();
        if (!props.mountain.latlng || !page) return;
        const [lat, lon] = props.mountain.latlng;
        updateRoute({ lat, lon, page });
    };

    const href = page ? `#page=${page}` : '#';

    return <a className="text-black no-underline hover:shadow"
        href={href}
        onClick={handleClick}> <Card imageUrl={picture}
            title={label}>
            {props.mountain.places.length + 1} areas,
            {routes.length} routes
        </Card>
    </a>
}
